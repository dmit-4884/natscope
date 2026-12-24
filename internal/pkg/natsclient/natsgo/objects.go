// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"fmt"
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

	// objectStallTimeout ends a streamed transfer that hears nothing from NATS for that long.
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

// CheckObject reports whether a download of the version nuid of an object would work: it fails with errs.ErrObjectNotFound
// when the object is gone, with errs.ErrObjectChanged when the bucket holds another version, and with
// errs.ErrObjectDamaged when a part of its content is missing.
func (c *Client) CheckObject(ctx context.Context, bucket, name, nuid string) error {
	if err := validateNATSSubjectLength("object name", name); err != nil {
		return wrapErr(err)
	}
	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()

	obj, err := c.jetStream.ObjectStore(ctx, bucket)
	if err != nil {
		return wrapErr(err)
	}
	info, err := obj.GetInfo(ctx, name)
	if err != nil {
		return wrapErr(err)
	}
	if info.NUID != nuid {
		return errs.ErrObjectChanged
	}
	if info.Opts != nil && info.Opts.Link != nil {
		return nil
	}

	stream, err := c.jetStream.Stream(ctx, objectStreamPrefix+bucket)
	if err != nil {
		return wrapErr(err)
	}
	chunks := fmt.Sprintf(subjObjectChunk, bucket) + nuid
	stored, err := stream.Info(ctx, jetstream.WithSubjectFilter(chunks))
	if err != nil {
		return wrapErr(err)
	}
	if stored.State.Subjects[chunks] != uint64(info.Chunks) {
		return errs.ErrObjectDamaged
	}
	return nil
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

// Read fails with errs.ErrNATSTimeout when no data came in time, and at the end of the content with
// errs.ErrObjectDamaged when that does not match its digest.
func (o *objectStream) Read(p []byte) (int, error) {
	n, err := o.result.Read(p)
	if err == nil || errors.Is(err, io.EOF) {
		return n, err
	}
	if isTimeout(err) {
		return n, errors.Join(errs.ErrNATSTimeout, err)
	}
	return n, wrapErr(err)
}

func (o *objectStream) Close() error {
	defer o.release()
	return o.result.Close()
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

	unlock, err := c.configLocks.Lock(ctx, objectStreamPrefix+bucket)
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
