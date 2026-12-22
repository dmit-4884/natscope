// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"encoding/base64"
	"fmt"
	"io"

	"github.com/nats-io/nats.go/jetstream"
)

// The names of the streams behind the buckets: KV_<bucket> and OBJ_<bucket>.
const (
	kvStreamPrefix     = "KV_"
	objectStreamPrefix = "OBJ_"
)

// Subject templates a client publishes to when it writes to a bucket: a key, and the chunks and the metadata of objects.
const (
	subjKVKey       = "$KV.%s."
	subjObjectChunk = "$O.%s.C."
	subjObjectMeta  = "$O.%s.M."
)

// readSubjects are what reading the last message on subject from stream publishes to. A call names only the subjects it
// publishes to itself, because a refusal ends every running call that names its subject.
func (w *jetStreamWatch) readSubjects(stream, subject string) []string {
	return w.subjectsFor(stream, subjMsgGet, subjDirectGet, subjDirectGetPrefix+subject)
}

// validateBucketName rejects a bucket whose stream name would exceed MaxNATSNameLength. The name is part of the API
// subject, and the server closes the connection on a subject longer than its control line.
func validateBucketName(streamPrefix, bucket string) error {
	return wrapErr(validateLength("bucket name", bucket, MaxNATSNameLength-len(streamPrefix)))
}

// watchStore runs fn, a call on a bucket, under a violation watch for subjects. Apart from a violation and a timeout,
// it returns the error of fn as it is: the client tells the answers of a store apart by their SDK errors.
func watchStore[T any](ctx context.Context, w *jetStreamWatch, subjects []string, fn func(ctx context.Context) (T, error)) (T, error) {
	var out T
	err := w.pw.WatchRequest(ctx, subjects, func(ctx context.Context) error {
		var fnErr error
		out, fnErr = fn(ctx)
		return fnErr
	})
	if isTimeout(err) {
		err = w.pw.explainTimeout(err, fallbackWindow)
	}
	return out, err
}

// watchStoreOpen is watchStore for a call whose result goes on in the context fn receives: that context ends on a
// violation during the call, and with ctx afterwards.
func watchStoreOpen[T any](ctx context.Context, w *jetStreamWatch, subjects []string, fn func(ctx context.Context) (T, error)) (T, error) {
	ctx, cancel := context.WithCancel(ctx)
	out, err := watchStore(ctx, w, subjects, func(callCtx context.Context) (T, error) {
		defer context.AfterFunc(callCtx, cancel)()
		return fn(ctx)
	})
	if err != nil {
		cancel()
	}
	return out, err
}

func (w *jetStreamWatch) keyValue(kv jetstream.KeyValue, bucket string) jetstream.KeyValue {
	if kv == nil {
		return nil
	}
	return &keyValueWatch{KeyValue: kv, bucket: bucket, w: w}
}

func (w *jetStreamWatch) objectStore(store jetstream.ObjectStore, bucket string) jetstream.ObjectStore {
	if store == nil {
		return nil
	}
	return &objectStoreWatch{ObjectStore: store, bucket: bucket, w: w}
}

func (w *jetStreamWatch) KeyValue(ctx context.Context, bucket string) (jetstream.KeyValue, error) {
	if err := validateBucketName(kvStreamPrefix, bucket); err != nil {
		return nil, err
	}
	kv, err := watchStore(ctx, w, w.subjectsFor(kvStreamPrefix+bucket, subjStreamInfo), func(ctx context.Context) (jetstream.KeyValue, error) {
		return w.JetStream.KeyValue(ctx, bucket)
	})
	return w.keyValue(kv, bucket), err
}

func (w *jetStreamWatch) CreateKeyValue(ctx context.Context, cfg jetstream.KeyValueConfig) (jetstream.KeyValue, error) {
	if err := validateBucketName(kvStreamPrefix, cfg.Bucket); err != nil {
		return nil, err
	}
	subjects := append(w.subjects(subjAccountInfo), w.subjectsFor(kvStreamPrefix+cfg.Bucket, subjStreamCreate, subjStreamInfo)...)
	kv, err := watchStore(ctx, w, subjects, func(ctx context.Context) (jetstream.KeyValue, error) {
		return w.JetStream.CreateKeyValue(ctx, cfg)
	})
	return w.keyValue(kv, cfg.Bucket), err
}

func (w *jetStreamWatch) DeleteKeyValue(ctx context.Context, bucket string) error {
	if err := validateBucketName(kvStreamPrefix, bucket); err != nil {
		return err
	}
	_, err := watchStore(ctx, w, w.subjectsFor(kvStreamPrefix+bucket, subjStreamDelete), func(ctx context.Context) (struct{}, error) {
		return struct{}{}, w.JetStream.DeleteKeyValue(ctx, bucket)
	})
	return err
}

func (w *jetStreamWatch) KeyValueStores(ctx context.Context) jetstream.KeyValueLister {
	ctx, end := w.watchLister(ctx, w.subjects(subjStreamList))
	return &keyValueLister{KeyValueLister: w.JetStream.KeyValueStores(ctx), w: w, end: end}
}

func (w *jetStreamWatch) ObjectStore(ctx context.Context, bucket string) (jetstream.ObjectStore, error) {
	if err := validateBucketName(objectStreamPrefix, bucket); err != nil {
		return nil, err
	}
	store, err := watchStore(ctx, w, w.subjectsFor(objectStreamPrefix+bucket, subjStreamInfo), func(ctx context.Context) (jetstream.ObjectStore, error) {
		return w.JetStream.ObjectStore(ctx, bucket)
	})
	return w.objectStore(store, bucket), err
}

func (w *jetStreamWatch) CreateObjectStore(ctx context.Context, cfg jetstream.ObjectStoreConfig) (jetstream.ObjectStore, error) {
	if err := validateBucketName(objectStreamPrefix, cfg.Bucket); err != nil {
		return nil, err
	}
	subjects := w.subjectsFor(objectStreamPrefix+cfg.Bucket, subjStreamCreate)
	store, err := watchStore(ctx, w, subjects, func(ctx context.Context) (jetstream.ObjectStore, error) {
		return w.JetStream.CreateObjectStore(ctx, cfg)
	})
	return w.objectStore(store, cfg.Bucket), err
}

func (w *jetStreamWatch) DeleteObjectStore(ctx context.Context, bucket string) error {
	if err := validateBucketName(objectStreamPrefix, bucket); err != nil {
		return err
	}
	_, err := watchStore(ctx, w, w.subjectsFor(objectStreamPrefix+bucket, subjStreamDelete), func(ctx context.Context) (struct{}, error) {
		return struct{}{}, w.JetStream.DeleteObjectStore(ctx, bucket)
	})
	return err
}

func (w *jetStreamWatch) ObjectStores(ctx context.Context) jetstream.ObjectStoresLister {
	ctx, end := w.watchLister(ctx, w.subjects(subjStreamList))
	return &objectStoresLister{ObjectStoresLister: w.JetStream.ObjectStores(ctx), w: w, end: end}
}

// keyValueWatch decorates [jetstream.KeyValue] for one bucket.
type keyValueWatch struct {
	jetstream.KeyValue
	bucket string
	w      *jetStreamWatch
}

func (k *keyValueWatch) read(key string) []string {
	return k.w.readSubjects(kvStreamPrefix+k.bucket, k.subject(key))
}

// consume is what a read of many entries publishes to.
func (k *keyValueWatch) consume() []string {
	return k.w.subjectsFor(kvStreamPrefix+k.bucket, subjConsumerCreate)
}

// writes is what a write to key publishes to, with the read that Create falls back on. A mirror publishes to the
// bucket it copies; a refusal there names the cause once the call has timed out.
func (k *keyValueWatch) writes(key string) []string {
	subject := k.subject(key)
	return append(k.read(key), append(k.w.subjects(defaultAPIPrefix+"."+subject), subject)...)
}

func (k *keyValueWatch) subject(key string) string {
	return fmt.Sprintf(subjKVKey, k.bucket) + key
}

func (k *keyValueWatch) Get(ctx context.Context, key string) (jetstream.KeyValueEntry, error) {
	return watchStore(ctx, k.w, k.read(key), func(ctx context.Context) (jetstream.KeyValueEntry, error) {
		return k.KeyValue.Get(ctx, key)
	})
}

func (k *keyValueWatch) Put(ctx context.Context, key string, value []byte) (uint64, error) {
	return watchStore(ctx, k.w, k.writes(key), func(ctx context.Context) (uint64, error) {
		return k.KeyValue.Put(ctx, key, value)
	})
}

func (k *keyValueWatch) Create(ctx context.Context, key string, value []byte, opts ...jetstream.KVCreateOpt) (uint64, error) {
	return watchStore(ctx, k.w, k.writes(key), func(ctx context.Context) (uint64, error) {
		return k.KeyValue.Create(ctx, key, value, opts...)
	})
}

func (k *keyValueWatch) Update(ctx context.Context, key string, value []byte, revision uint64) (uint64, error) {
	return watchStore(ctx, k.w, k.writes(key), func(ctx context.Context) (uint64, error) {
		return k.KeyValue.Update(ctx, key, value, revision)
	})
}

func (k *keyValueWatch) Delete(ctx context.Context, key string, opts ...jetstream.KVDeleteOpt) error {
	_, err := watchStore(ctx, k.w, k.writes(key), func(ctx context.Context) (struct{}, error) {
		return struct{}{}, k.KeyValue.Delete(ctx, key, opts...)
	})
	return err
}

func (k *keyValueWatch) Purge(ctx context.Context, key string, opts ...jetstream.KVDeleteOpt) error {
	_, err := watchStore(ctx, k.w, k.writes(key), func(ctx context.Context) (struct{}, error) {
		return struct{}{}, k.KeyValue.Purge(ctx, key, opts...)
	})
	return err
}

func (k *keyValueWatch) WatchFiltered(ctx context.Context, keys []string, opts ...jetstream.WatchOpt) (jetstream.KeyWatcher, error) {
	return watchStoreOpen(ctx, k.w, k.consume(), func(ctx context.Context) (jetstream.KeyWatcher, error) {
		return k.KeyValue.WatchFiltered(ctx, keys, opts...)
	})
}

func (k *keyValueWatch) History(ctx context.Context, key string, opts ...jetstream.WatchOpt) ([]jetstream.KeyValueEntry, error) {
	return watchStore(ctx, k.w, k.consume(), func(ctx context.Context) ([]jetstream.KeyValueEntry, error) {
		return k.KeyValue.History(ctx, key, opts...)
	})
}

func (k *keyValueWatch) Status(ctx context.Context) (jetstream.KeyValueStatus, error) {
	return watchStore(ctx, k.w, k.w.subjectsFor(kvStreamPrefix+k.bucket, subjStreamInfo), k.KeyValue.Status)
}

// objectStoreWatch decorates [jetstream.ObjectStore] for one bucket.
type objectStoreWatch struct {
	jetstream.ObjectStore
	bucket string
	w      *jetStreamWatch
}

func (o *objectStoreWatch) api(templates ...string) []string {
	return o.w.subjectsFor(objectStreamPrefix+o.bucket, templates...)
}

// meta is the subject of the metadata of the object name.
func (o *objectStoreWatch) meta(name string) string {
	return fmt.Sprintf(subjObjectMeta, o.bucket) + base64.URLEncoding.EncodeToString([]byte(name))
}

// read is what reading the metadata of the object name publishes to.
func (o *objectStoreWatch) read(name string) []string {
	return o.w.readSubjects(objectStreamPrefix+o.bucket, o.meta(name))
}

func (o *objectStoreWatch) GetInfo(ctx context.Context, name string, opts ...jetstream.GetObjectInfoOpt) (*jetstream.ObjectInfo, error) {
	return watchStore(ctx, o.w, o.read(name), func(ctx context.Context) (*jetstream.ObjectInfo, error) {
		return o.ObjectStore.GetInfo(ctx, name, opts...)
	})
}

func (o *objectStoreWatch) Get(ctx context.Context, name string, opts ...jetstream.GetObjectOpt) (jetstream.ObjectResult, error) {
	return watchStoreOpen(ctx, o.w, append(o.read(name), o.api(subjConsumerCreate)...), func(ctx context.Context) (jetstream.ObjectResult, error) {
		return o.ObjectStore.Get(ctx, name, opts...)
	})
}

func (o *objectStoreWatch) List(ctx context.Context, opts ...jetstream.ListObjectsOpt) ([]*jetstream.ObjectInfo, error) {
	subjects := append(o.w.readSubjects(objectStreamPrefix+o.bucket, fmt.Sprintf(subjObjectMeta, o.bucket)+">"), o.api(subjConsumerCreate)...)
	return watchStore(ctx, o.w, subjects, func(ctx context.Context) ([]*jetstream.ObjectInfo, error) {
		return o.ObjectStore.List(ctx, opts...)
	})
}

// Put watches the read of the object it replaces and the chunks. It leaves out the metadata, which nats.go publishes
// last: ending the call on that refusal would keep nats.go from removing the chunks, so there the violation explains the
// timeout instead.
func (o *objectStoreWatch) Put(ctx context.Context, meta jetstream.ObjectMeta, r io.Reader) (*jetstream.ObjectInfo, error) {
	return watchStore(ctx, o.w, append(o.read(meta.Name), fmt.Sprintf(subjObjectChunk, o.bucket)), func(ctx context.Context) (*jetstream.ObjectInfo, error) {
		return o.ObjectStore.Put(ctx, meta, r)
	})
}

func (o *objectStoreWatch) Delete(ctx context.Context, name string) error {
	subjects := append(o.read(name), append(o.api(subjStreamPurge), o.meta(name))...)
	_, err := watchStore(ctx, o.w, subjects, func(ctx context.Context) (struct{}, error) {
		return struct{}{}, o.ObjectStore.Delete(ctx, name)
	})
	return err
}

func (o *objectStoreWatch) Seal(ctx context.Context) error {
	_, err := watchStore(ctx, o.w, o.api(subjStreamInfo, subjStreamUpdate), func(ctx context.Context) (struct{}, error) {
		return struct{}{}, o.ObjectStore.Seal(ctx)
	})
	return err
}

func (o *objectStoreWatch) Status(ctx context.Context) (jetstream.ObjectStoreStatus, error) {
	return watchStore(ctx, o.w, o.api(subjStreamInfo), o.ObjectStore.Status)
}

type keyValueLister struct {
	jetstream.KeyValueLister
	w   *jetStreamWatch
	end func() error
}

func (l *keyValueLister) Error() error { return l.w.listerErr(l.end, l.KeyValueLister.Error()) }

type objectStoresLister struct {
	jetstream.ObjectStoresLister
	w   *jetStreamWatch
	end func() error
}

func (l *objectStoresLister) Error() error { return l.w.listerErr(l.end, l.ObjectStoresLister.Error()) }
