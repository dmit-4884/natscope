// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"bytes"
	"context"
	"errors"
	"io"
	"time"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/runtime/concurrency"
	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	corecontext "github.com/altessa-s/go-atlas-core/context"
)

const (
	// objectOperationTimeout bounds Object Store operations; longer than kvOperationTimeout for larger payloads.
	objectOperationTimeout = 30 * time.Second

	// objectCountTimeout bounds the count of the objects of one bucket, which a listing does without.
	objectCountTimeout = 5 * time.Second

	// objectStallTimeout ends a streamed download that gets no data from NATS for that long.
	objectStallTimeout = 30 * time.Second

	// maxGetObjectBytes caps GetObject's in-memory buffer; matches the transport's maxRequestBytes.
	maxGetObjectBytes = 32 << 20 // 32 MiB

	// objChunksSubjectSuffix and objMetaSubjectSuffix mirror nats.go's Object Store subject layout.
	objChunksSubjectSuffix = ".C.>"
	objMetaSubjectSuffix   = ".M.>"
)

// streamInfoProvider exposes the jetstream.StreamInfo behind *jetstream.ObjectBucketStatus.
type streamInfoProvider interface {
	StreamInfo() *jetstream.StreamInfo
}

// ListObjectBuckets returns all Object Store buckets in the connection.
func (c *Client) ListObjectBuckets(ctx context.Context) ([]entities.ObjectBucketInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	var statuses []jetstream.ObjectStoreStatus
	lister := c.jetStream.ObjectStores(ctx)
	for status := range lister.Status() {
		statuses = append(statuses, status)
	}
	if err := lister.Error(); err != nil {
		return nil, wrapErr(err)
	}

	buckets, err := concurrency.ProcessCollect(ctx, statuses,
		func(ctx context.Context, status jetstream.ObjectStoreStatus) (entities.ObjectBucketInfo, error) {
			return toObjectBucketInfo(status, countObjects(ctx, c.jetStream, status.Bucket())), nil
		},
	)
	return buckets, wrapErr(err)
}

// countObjects returns the object count, or nil when the bucket cannot be read: a missing permission or an offline
// stream does not hide the bucket itself.
func countObjects(ctx context.Context, js jetstream.JetStream, bucket string) *uint64 {
	ctx, cancel := corecontext.WithMaxTimeout(ctx, objectCountTimeout)
	defer cancel()
	obj, err := js.ObjectStore(ctx, bucket)
	if err != nil {
		return nil
	}
	list, err := obj.List(ctx)
	if err != nil && !errors.Is(err, jetstream.ErrNoObjectsFound) {
		return nil
	}
	return new(uint64(len(list)))
}

// CreateObjectBucket creates a new Object Store bucket.
func (c *Client) CreateObjectBucket(ctx context.Context, config entities.ObjectBucketConfig) (*entities.ObjectBucketInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	_ = normalize.Normalize(&config) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	objConfig := convert.Convert(config, &jetstream.ObjectStoreConfig{},
		convert.WithIgnoreFields("TTL"),
	)
	objConfig.TTL = config.TTL
	obj, err := c.jetStream.CreateObjectStore(ctx, *objConfig)
	if err != nil {
		return nil, wrapErr(err)
	}

	status, err := obj.Status(ctx)
	if err != nil {
		return nil, wrapErr(err)
	}

	// A freshly created bucket has no objects yet.
	result := toObjectBucketInfo(status, new(uint64))
	return &result, nil
}

// DeleteObjectBucket deletes an Object Store bucket and all its objects once verifyObjectBucket accepts it.
func (c *Client) DeleteObjectBucket(ctx context.Context, bucket string) error {
	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	obj, err := c.jetStream.ObjectStore(ctx, bucket)
	if err != nil {
		return wrapErr(err)
	}
	if err := verifyObjectBucket(ctx, obj, bucket); err != nil {
		return err
	}

	if err := c.jetStream.DeleteObjectStore(ctx, bucket); err != nil {
		return wrapErr(err)
	}

	return nil
}

// GetObjectBucket returns information about a specific Object Store bucket.
func (c *Client) GetObjectBucket(ctx context.Context, bucket string) (*entities.ObjectBucketInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	obj, err := c.jetStream.ObjectStore(ctx, bucket)
	if err != nil {
		return nil, wrapErr(err)
	}

	status, err := obj.Status(ctx)
	if err != nil {
		return nil, wrapErr(err)
	}

	result := toObjectBucketInfo(status, countObjects(ctx, c.jetStream, bucket))
	return &result, nil
}

// ListObjects returns all objects in an Object Store bucket; an empty bucket
// returns an empty slice.
func (c *Client) ListObjects(ctx context.Context, bucket string) ([]*entities.ObjectInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	obj, err := c.jetStream.ObjectStore(ctx, bucket)
	if err != nil {
		return nil, wrapErr(err)
	}

	list, err := obj.List(ctx)
	if errors.Is(err, jetstream.ErrNoObjectsFound) {
		return []*entities.ObjectInfo{}, nil
	}
	if err != nil {
		return nil, wrapErr(err)
	}

	return slices.To(list, toObjectInfo), nil
}

// GetObject returns an object's content and metadata from a single Get, so the two always match.
// A link is followed to its target; a link to a whole bucket is rejected.
func (c *Client) GetObject(ctx context.Context, bucket string, name string) ([]byte, *entities.ObjectInfo, error) {
	if err := validateNATSSubjectLength("object name", name); err != nil {
		return nil, nil, wrapErr(err)
	}

	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	obj, err := c.jetStream.ObjectStore(ctx, bucket)
	if err != nil {
		return nil, nil, wrapErr(err)
	}

	result, err := obj.Get(ctx, name)
	if err != nil {
		if errors.Is(err, jetstream.ErrCantGetBucket) {
			return nil, nil, errs.ErrObjectLinkToBucket
		}
		return nil, nil, wrapErr(err)
	}
	defer result.Close() //nolint:errcheck // best-effort close

	info, err := result.Info()
	if err != nil {
		return nil, nil, wrapErr(err)
	}
	if info.Size > maxGetObjectBytes {
		return nil, nil, errs.ErrObjectTooLargeToRetrieve
	}

	data, err := io.ReadAll(result)
	if err != nil {
		return nil, nil, wrapErr(err)
	}

	return data, toObjectInfo(info), nil
}

// checkObjectCapacity refuses a Put that would clearly exceed the bucket's max_bytes before nats.go's
// async Put can replace the current object. It is best-effort: an unreadable status lets the Put proceed.
func checkObjectCapacity(ctx context.Context, obj jetstream.ObjectStore, name string, newSize int64) error {
	status, err := obj.Status(ctx)
	if err != nil {
		return nil //nolint:nilerr // best-effort guard
	}
	provider, ok := status.(streamInfoProvider)
	if !ok {
		return nil
	}
	info := provider.StreamInfo()
	if info == nil || info.Config.MaxBytes <= 0 {
		return nil
	}

	var oldSize int64
	if existing, getErr := obj.GetInfo(ctx, name); getErr == nil && existing != nil {
		oldSize = int64(existing.Size) //nolint:gosec // sizes fit int64
	}

	if int64(info.State.Bytes)-oldSize+newSize <= info.Config.MaxBytes { //nolint:gosec // same
		return nil
	}
	return errs.ErrObjectBucketCapacityExceeded
}

// PutObject stores an object, serializing writes per (bucket, name) and refusing ones that overflow the bucket.
func (c *Client) PutObject(
	ctx context.Context,
	bucket string,
	meta entities.ObjectMeta,
	data []byte,
) (*entities.ObjectInfo, error) {
	if err := validateNATSSubjectLength("object name", meta.Name); err != nil {
		return nil, wrapErr(err)
	}

	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	unlock, err := c.lockObjectPut(ctx, bucket, meta.Name)
	if err != nil {
		return nil, err
	}
	defer unlock()

	obj, err := c.jetStream.ObjectStore(ctx, bucket)
	if err != nil {
		return nil, wrapErr(err)
	}

	if capErr := checkObjectCapacity(ctx, obj, meta.Name, int64(len(data))); capErr != nil { //nolint:gosec // data is bounded by maxRequestBytes
		return nil, capErr
	}

	objMeta := convert.Convert(meta, &jetstream.ObjectMeta{})

	info, err := putObject(ctx, obj, *objMeta, bytes.NewReader(data))
	if err != nil {
		return nil, wrapErr(err)
	}

	return toObjectInfo(info), nil
}

// putObject stores r in chunks until r ends or ctx does. nats.go removes the chunks of a failed upload with the context
// it was given, so that context outlives ctx, whose end reaches nats.go as a read error instead.
func putObject(ctx context.Context, obj jetstream.ObjectStore, meta jetstream.ObjectMeta, r io.Reader) (*jetstream.ObjectInfo, error) {
	return obj.Put(context.WithoutCancel(ctx), meta, contextReader{ctx: ctx, r: r})
}

// contextReader fails a read once ctx is done, and reports a request body that ends early as canceled: its client left.
type contextReader struct {
	ctx context.Context //nolint:containedctx // io.Reader takes no context
	r   io.Reader
}

func (c contextReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	n, err := c.r.Read(p)
	if errors.Is(err, io.ErrUnexpectedEOF) {
		err = context.Canceled
	}
	return n, err
}

// OpenObject streams an object's content for as long as ctx lives and data keeps coming; the caller closes the reader.
func (c *Client) OpenObject(ctx context.Context, bucket, name string) (io.ReadCloser, *entities.ObjectInfo, error) {
	return c.openObject(ctx, bucket, name, objectStallTimeout)
}

// openObject is OpenObject that gives up on a read once no data came for stall.
func (c *Client) openObject(ctx context.Context, bucket, name string, stall time.Duration) (io.ReadCloser, *entities.ObjectInfo, error) {
	if err := validateNATSSubjectLength("object name", name); err != nil {
		return nil, nil, wrapErr(err)
	}

	lookupCtx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	obj, err := c.jetStream.ObjectStore(lookupCtx, bucket)
	cancel()
	if err != nil {
		return nil, nil, wrapErr(err)
	}

	readCtx, release := context.WithCancel(ctx)
	lookup := time.AfterFunc(objectOperationTimeout, release)
	result, err := obj.Get(withStall(readCtx, stall), name)
	if !lookup.Stop() && ctx.Err() == nil {
		err = errs.ErrNATSTimeout
	}
	if err != nil {
		release()
		if errors.Is(err, jetstream.ErrCantGetBucket) {
			return nil, nil, errs.ErrObjectLinkToBucket
		}
		return nil, nil, wrapErr(err)
	}
	stream := &objectStream{result: result, release: release}
	info, err := result.Info()
	if err != nil {
		_ = stream.Close() //nolint:errcheck // the Info error wins
		return nil, nil, wrapErr(err)
	}
	return stream, toObjectInfo(info), nil
}

// withStall returns ctx with a reported deadline that stays stall ahead. nats.go gives an object read without a deadline
// 5 seconds in total and otherwise bounds each read by the deadline, so this one limits the wait for data and not the
// download.
func withStall(ctx context.Context, stall time.Duration) context.Context {
	return stallContext{Context: ctx, stall: stall}
}

type stallContext struct {
	context.Context //nolint:containedctx // a context itself
	stall           time.Duration
}

func (c stallContext) Deadline() (time.Time, bool) {
	return until(c.Context, c.stall), true
}

// objectStream is the content of an object; closing it ends the read behind it.
type objectStream struct {
	result  jetstream.ObjectResult
	release context.CancelFunc
}

// Read fails with errs.ErrNATSTimeout when no data came in time.
func (o *objectStream) Read(p []byte) (int, error) {
	n, err := o.result.Read(p)
	if err != nil && isTimeout(err) {
		return n, errors.Join(errs.ErrNATSTimeout, err)
	}
	return n, err
}

func (o *objectStream) Close() error {
	defer o.release()
	return o.result.Close()
}

// PutObjectStream stores an object read from r for as long as ctx lives, serializing writes per (bucket, name); size,
// when not negative, lets it refuse one that would overflow the bucket before writing.
func (c *Client) PutObjectStream(
	ctx context.Context,
	bucket string,
	meta entities.ObjectMeta,
	r io.Reader,
	size int64,
) (*entities.ObjectInfo, error) {
	if err := validateNATSSubjectLength("object name", meta.Name); err != nil {
		return nil, wrapErr(err)
	}

	lookupCtx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	unlock, err := c.lockObjectPut(lookupCtx, bucket, meta.Name)
	if err != nil {
		return nil, err
	}
	defer unlock()

	obj, err := c.jetStream.ObjectStore(lookupCtx, bucket)
	if err != nil {
		return nil, wrapErr(err)
	}
	if size >= 0 {
		if capErr := checkObjectCapacity(lookupCtx, obj, meta.Name, size); capErr != nil {
			return nil, capErr
		}
	}

	info, err := putObject(ctx, obj, *convert.Convert(meta, &jetstream.ObjectMeta{}), r)
	if err != nil {
		return nil, wrapErr(err)
	}
	return toObjectInfo(info), nil
}

// lockObjectPut serializes the uploads of one object. An upload that is still running when ctx times out fails the call
// with errs.ErrObjectUploadRunning.
func (c *Client) lockObjectPut(ctx context.Context, bucket, name string) (unlock func(), err error) {
	unlock, err = c.objectLocks.lock(ctx, bucket+"\x00"+name)
	if isTimeout(err) {
		return nil, errs.ErrObjectUploadRunning
	}
	return unlock, err
}

// DeleteObject deletes an object from an Object Store bucket.
func (c *Client) DeleteObject(ctx context.Context, bucket string, name string) error {
	if err := validateNATSSubjectLength("object name", name); err != nil {
		return wrapErr(err)
	}

	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	obj, err := c.jetStream.ObjectStore(ctx, bucket)
	if err != nil {
		return wrapErr(err)
	}

	if err := obj.Delete(ctx, name); err != nil {
		return wrapErr(err)
	}

	return nil
}

// SealObjectBucket makes an Object Store bucket read-only once verifyObjectBucket accepts it.
func (c *Client) SealObjectBucket(ctx context.Context, bucket string) error {
	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	obj, err := c.jetStream.ObjectStore(ctx, bucket)
	if err != nil {
		return wrapErr(err)
	}
	if err = verifyObjectBucket(ctx, obj, bucket); err != nil {
		return err
	}

	unlock, err := c.configLocks.lock(ctx, objectStreamPrefix+bucket)
	if err != nil {
		return wrapErr(err)
	}
	defer unlock()
	if err := obj.Seal(ctx); err != nil {
		return wrapErr(err)
	}

	return nil
}

// verifyObjectBucket confirms the bucket's stream has exactly the Object Store subjects.
// It is best-effort: an unreadable status lets the caller proceed.
func verifyObjectBucket(ctx context.Context, obj jetstream.ObjectStore, bucket string) error {
	status, err := obj.Status(ctx)
	if err != nil {
		return wrapErr(err)
	}
	provider, ok := status.(streamInfoProvider)
	if !ok {
		return nil
	}
	info := provider.StreamInfo()
	if info == nil {
		return nil
	}
	if objectStreamSubjectsValid(bucket, info.Config.Subjects) {
		return nil
	}
	return errors.Join(errs.ErrNotAKVOrObjectBucket, jetstream.ErrBadBucket)
}

func objectStreamSubjectsValid(bucket string, subjects []string) bool {
	if len(subjects) != 2 { //nolint:mnd // chunk + meta subjects
		return false
	}
	wantChunks := "$O." + bucket + objChunksSubjectSuffix
	wantMeta := "$O." + bucket + objMetaSubjectSuffix
	seenChunks, seenMeta := false, false
	for _, s := range subjects {
		switch s {
		case wantChunks:
			seenChunks = true
		case wantMeta:
			seenMeta = true
		}
	}
	return seenChunks && seenMeta
}

func toObjectBucketInfo(status jetstream.ObjectStoreStatus, objectCount *uint64) entities.ObjectBucketInfo {
	return entities.ObjectBucketInfo{
		Bucket:       status.Bucket(),
		Description:  status.Description(),
		Size:         status.Size(),
		Objects:      objectCount,
		Storage:      entities.StorageType(status.Storage()),
		Replicas:     status.Replicas(),
		Sealed:       status.Sealed(),
		IsCompressed: status.IsCompressed(),
		Metadata:     status.Metadata(),
	}
}

// toObjectInfo maps a jetstream object entry, including the link nested under Opts.
func toObjectInfo(info *jetstream.ObjectInfo) *entities.ObjectInfo {
	out := convert.Convert(info, &entities.ObjectInfo{})
	if info.Opts != nil && info.Opts.Link != nil {
		out.Link = &entities.ObjectLink{
			Bucket: info.Opts.Link.Bucket,
			Name:   info.Opts.Link.Name,
		}
	}
	return out
}
