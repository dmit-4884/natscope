// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

const (
	// objectChunkSize is the chunk size nats.go stores objects with.
	objectChunkSize = 128 << 10

	// maxUnackedChunks is how many chunks an upload sends ahead of the server's answers.
	maxUnackedChunks = 64

	// objectCleanupTimeout bounds what an upload does after its end: looking at the outcome and removing chunks.
	objectCleanupTimeout = 10 * time.Second

	// jsErrCodeStreamStoreFailed is the server's error for a message it cannot store, which nats.go has no constant for.
	jsErrCodeStreamStoreFailed = 10077
	// maxBytesReached is what the server says when the reason is the size limit of the stream.
	maxBytesReached = "maximum bytes exceeded"
)

// uploadIDPattern is what a caller may name a version: it is a token of the subject of the chunks.
var uploadIDPattern = regexp.MustCompile(`^[a-zA-Z0-9]{16,64}$`)

// PutObject stores an object, serializing writes per (bucket, name) and refusing ones that overflow the bucket.
func (c *Client) PutObject(ctx context.Context, bucket string, meta entities.ObjectMeta, data []byte) (*entities.ObjectInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, objectOperationTimeout)
	defer cancel()
	return c.PutObjectStream(ctx, bucket, meta, bytes.NewReader(data), int64(len(data)))
}

// PutObjectStream stores an object read from r for as long as ctx lives, serializing writes per (bucket, name) and, for a
// version the caller names, per (bucket, id). size, when not negative, lets it refuse an object that would overflow the
// bucket before writing. An upload that fails leaves the object it was to replace as it is.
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
	if meta.NUID != "" {
		unlockID, lockErr := c.lockObjectPut(lookupCtx, bucket, "\x00"+meta.NUID)
		if lockErr != nil {
			return nil, lockErr
		}
		defer unlockID()
	}

	upload, err := c.newObjectUpload(lookupCtx, bucket, meta, size)
	if err != nil {
		return nil, wrapErr(err)
	}
	if err := upload.run(ctx, r); err != nil {
		return nil, wrapErr(err)
	}
	return toObjectInfo(upload.info), nil
}

// lockObjectPut serializes the uploads of one object. An upload that is still running when ctx times out fails the call
// with errs.ErrObjectUploadRunning.
func (c *Client) lockObjectPut(ctx context.Context, bucket, name string) (unlock func(), err error) {
	unlock, err = c.objectLocks.Lock(ctx, bucket+"\x00"+name)
	if isTimeout(err) {
		return nil, errs.ErrObjectUploadRunning
	}
	return unlock, err
}

// objectUpload stores one version of an object the way nats.go does, in two steps: the chunks under a subject of their
// own and, once the server has confirmed all of them, the metadata, which takes the place of that of the version before.
// nats.go sends the metadata along with the chunks, and so replaces the object even when the server refuses a chunk.
type objectUpload struct {
	c      *Client
	stream jetstream.Stream

	info         *jetstream.ObjectInfo
	metaSubject  string
	chunkSubject string
	create       bool
	replaces     string

	// previous is the version to replace, nil for none, and previousSeq the message that describes it.
	previous    *jetstream.ObjectInfo
	previousSeq uint64

	unacked []jetstream.PubAckFuture
}

func (c *Client) newObjectUpload(ctx context.Context, bucket string, meta entities.ObjectMeta, size int64) (*objectUpload, error) {
	if meta.Name == "" {
		return nil, &errs.NATSValidationError{Description: "object name is required"}
	}
	// The bucket call names what is missing or wrong as a bucket and not as a stream.
	if _, err := c.jetStream.ObjectStore(ctx, bucket); err != nil {
		return nil, err
	}
	stream, err := c.jetStream.Stream(ctx, objectStreamPrefix+bucket)
	if err != nil {
		return nil, err
	}

	if meta.NUID != "" && !uploadIDPattern.MatchString(meta.NUID) {
		return nil, &errs.NATSValidationError{Description: "the id of an upload has 16 to 64 letters and digits"}
	}
	objMeta := convert.Convert(meta, &jetstream.ObjectMeta{})
	objMeta.Opts = &jetstream.ObjectMetaOptions{ChunkSize: objectChunkSize}
	id := cmp.Or(meta.NUID, rand.Text())
	u := &objectUpload{
		c:            c,
		stream:       stream,
		info:         &jetstream.ObjectInfo{ObjectMeta: *objMeta, Bucket: bucket, NUID: id},
		metaSubject:  fmt.Sprintf(subjObjectMeta, bucket) + base64.URLEncoding.EncodeToString([]byte(meta.Name)),
		chunkSubject: fmt.Sprintf(subjObjectChunk, bucket) + id,
		create:       meta.Create,
		replaces:     meta.Replaces,
	}
	if u.previous, u.previousSeq, err = u.stored(ctx); err != nil {
		return nil, err
	}
	if u.create && u.previous != nil {
		return nil, errs.ErrObjectAlreadyExists
	}
	if u.replaces != "" {
		if u.previous == nil || u.previous.NUID != u.replaces {
			return nil, errs.ErrObjectChanged
		}
		u.info.Headers, u.info.Metadata = u.previous.Headers, u.previous.Metadata
		u.info.Description = cmp.Or(u.info.Description, u.previous.Description)
	}
	if meta.NUID != "" {
		if err := u.checkIDFree(ctx); err != nil {
			return nil, err
		}
	}
	// The previous version stays until the new one is complete, so the bucket has to hold both.
	if info := stream.CachedInfo(); info.Config.MaxBytes > 0 && size > info.Config.MaxBytes-int64(info.State.Bytes) { //nolint:gosec // sizes fit int64
		return nil, errs.ErrObjectBucketCapacityExceeded
	}
	return u, nil
}

// checkIDFree returns errs.ErrObjectUploadIDTaken when the bucket holds an upload with the id of u: the chunks of both
// would mix, and the end of either removes them all.
func (u *objectUpload) checkIDFree(ctx context.Context) error {
	if u.previous != nil && u.previous.NUID == u.info.NUID {
		return errs.ErrObjectUploadIDTaken
	}
	info, err := u.stream.Info(ctx, jetstream.WithSubjectFilter(u.chunkSubject))
	if err != nil {
		return err
	}
	if info.State.Subjects[u.chunkSubject] > 0 {
		return errs.ErrObjectUploadIDTaken
	}
	return nil
}

// stored returns the version of the object in the bucket, nil for none or a deleted one, and the message about it.
func (u *objectUpload) stored(ctx context.Context) (*jetstream.ObjectInfo, uint64, error) {
	msg, err := u.stream.GetLastMsgForSubject(ctx, u.metaSubject)
	if errors.Is(err, errs.ErrMsgNotFound) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	var info jetstream.ObjectInfo
	if err := json.Unmarshal(msg.Data, &info); err != nil {
		return nil, 0, coreerrs.WrapOperation(err, "read object metadata")
	}
	if info.Deleted {
		return nil, msg.Sequence, nil
	}
	return &info, msg.Sequence, nil
}

func (u *objectUpload) run(ctx context.Context, r io.Reader) error {
	if err := u.storeChunks(ctx, r); err != nil {
		u.removeChunks(ctx)
		return err
	}
	// The content is complete, so a caller that leaves now does not undo it.
	ctx = context.WithoutCancel(ctx)
	if err := u.storeMeta(ctx); err != nil {
		if u.refused(err) {
			u.removeChunks(ctx)
			return err
		}
		// The server may have stored the metadata, or be about to. The chunks stay for it then.
		checkCtx, cancel := corecontext.ApplyTimeout(ctx, objectCleanupTimeout)
		defer cancel()
		if current, _, checkErr := u.stored(checkCtx); checkErr != nil || current == nil || current.NUID != u.info.NUID {
			return err
		}
	}
	u.info.ModTime = time.Now().UTC()
	if u.previous != nil {
		u.purge(ctx, fmt.Sprintf(subjObjectChunk, u.info.Bucket)+u.previous.NUID)
	}
	return nil
}

// storeChunks stores the content of r and returns once the server has confirmed all of it.
func (u *objectUpload) storeChunks(ctx context.Context, r io.Reader) error {
	js, err := jetstream.New(u.c.conn, jetstream.WithPublishAsyncTimeout(objectStallTimeout))
	if err != nil {
		return err
	}
	defer js.CleanupPublisher()

	err = u.c.permWatch.WatchRequest(ctx, []string{u.chunkSubject}, func(ctx context.Context) error {
		return u.sendChunks(ctx, js, contextReader{ctx: ctx, r: r})
	})
	if publishDenied(wrapErr(err)) {
		return err // the server answers no publish it denies
	}
	// A chunk that lands after the others were removed would stay in the bucket.
	settleCtx, cancel := corecontext.ApplyTimeout(context.WithoutCancel(ctx), objectCleanupTimeout)
	defer cancel()
	for len(u.unacked) > 0 && settleCtx.Err() == nil {
		_ = u.settle(settleCtx, 0) //nolint:errcheck // the upload has failed already
	}
	if isTimeout(err) {
		return u.c.permWatch.explainTimeout(err, fallbackWindow)
	}
	return capacityError(wrapErr(noAnswer(err)))
}

func (u *objectUpload) sendChunks(ctx context.Context, js jetstream.JetStream, r io.Reader) error {
	digest := sha256.New()
	for {
		// Each chunk has its own memory: nats.go may send it again.
		chunk := make([]byte, objectChunkSize)
		n, readErr := io.ReadFull(r, chunk)
		ended := errors.Is(readErr, io.EOF) || errors.Is(readErr, io.ErrUnexpectedEOF)
		if readErr != nil && !ended {
			return readErr
		}
		if n > 0 {
			digest.Write(chunk[:n])
			ack, err := js.PublishAsync(u.chunkSubject, chunk[:n])
			if err != nil {
				return err
			}
			u.unacked = append(u.unacked, ack)
			u.info.Size += uint64(n)
			u.info.Chunks++
		}
		if ended {
			u.info.Digest = jetstream.GetObjectDigestValue(digest)
			return u.settle(ctx, 0)
		}
		if err := u.settle(ctx, maxUnackedChunks); err != nil {
			return err
		}
	}
}

// settle waits until no more than left chunks are without an answer, and returns the first refusal.
func (u *objectUpload) settle(ctx context.Context, left int) error {
	for len(u.unacked) > left {
		ack := u.unacked[0]
		var err error
		select {
		case <-ack.Ok():
		case err = <-ack.Err():
		case <-ctx.Done():
			return ctx.Err()
		}
		u.unacked = u.unacked[1:]
		if err != nil {
			return err
		}
	}
	return nil
}

func (u *objectUpload) storeMeta(ctx context.Context) error {
	data, err := json.Marshal(u.info)
	if err != nil {
		return coreerrs.WrapOperation(err, "encode object metadata")
	}
	msg := nats.NewMsg(u.metaSubject)
	msg.Header.Set(jetstream.MsgRollup, jetstream.MsgRollupSubject)
	msg.Data = data

	var opts []jetstream.PublishOpt
	if u.create || u.replaces != "" {
		opts = append(opts, jetstream.WithExpectLastSequencePerSubject(u.previousSeq))
	}
	_, err = u.c.jetStream.PublishMsg(ctx, msg, opts...)
	if apiErr, ok := errors.AsType[*errs.NATSAPIError](err); ok && sequenceConflict(apiErr) {
		if u.create {
			return errs.ErrObjectAlreadyExists
		}
		return errs.ErrObjectChanged
	}
	return capacityError(noAnswer(err))
}

// refused reports whether err is certain to have kept the metadata out of the bucket.
func (u *objectUpload) refused(err error) bool {
	if permErr, ok := errors.AsType[*errs.NATSPermissionError](err); ok {
		return permErr.Subject == u.metaSubject
	}
	if apiErr, ok := errors.AsType[*errs.NATSAPIError](err); ok && apiErr != nil {
		return true
	}
	return errors.Is(err, errs.ErrObjectAlreadyExists) || errors.Is(err, errs.ErrObjectChanged) || errors.Is(err, errs.ErrObjectBucketCapacityExceeded) ||
		errors.Is(err, errs.ErrNATSInvalidArgument) || errors.Is(err, jetstream.ErrNoStreamResponse)
}

func (u *objectUpload) removeChunks(ctx context.Context) {
	if u.info.Chunks > 0 {
		u.purge(ctx, u.chunkSubject)
	}
}

// purge removes the chunks under subject, also after ctx has ended. A server that refuses leaves chunks nothing names.
func (u *objectUpload) purge(ctx context.Context, subject string) {
	ctx, cancel := corecontext.ApplyTimeout(context.WithoutCancel(ctx), objectCleanupTimeout)
	defer cancel()
	_ = u.stream.Purge(ctx, jetstream.WithPurgeSubject(subject)) //nolint:errcheck // the outcome of the upload stands
}

// capacityError turns a refusal of the server to go over the size limit of the bucket into
// errs.ErrObjectBucketCapacityExceeded.
func capacityError(err error) error {
	apiErr, ok := errors.AsType[*errs.NATSAPIError](err)
	if ok && apiErr.ErrorCode == jsErrCodeStreamStoreFailed && strings.Contains(apiErr.Description, maxBytesReached) {
		return errs.ErrObjectBucketCapacityExceeded
	}
	return err
}

// sequenceConflict reports whether the server refused a message because its subject has another last sequence.
func sequenceConflict(err *errs.NATSAPIError) bool {
	return err.ErrorCode == uint16(jetstream.JSErrCodeStreamWrongLastSequence) ||
		err.ErrorCode == uint16(jetstream.JSErrCodeStreamWrongLastSequenceConstant)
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
