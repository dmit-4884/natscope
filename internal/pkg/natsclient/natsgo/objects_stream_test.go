// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"bytes"
	"context"
	"crypto/sha256"
	"io"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func TestObjectStream_MovesAnObjectPastTheUnaryLimit(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	_, err = js.CreateObjectStore(t.Context(), jetstream.ObjectStoreConfig{Bucket: "BIG"})
	require.NoError(t, err)
	c := dialClient(t, url)
	content := bytes.Repeat([]byte("natscope-"), (maxGetObjectBytes+1<<20)/9)

	info, err := c.PutObjectStream(t.Context(), "BIG", entities.ObjectMeta{Name: "dump.bin"}, bytes.NewReader(content), int64(len(content)))
	require.NoError(t, err)
	assert.Equal(t, uint64(len(content)), info.Size)

	r, got, err := c.OpenObject(t.Context(), "BIG", "dump.bin")
	require.NoError(t, err)
	t.Cleanup(func() { _ = r.Close() })
	assert.Equal(t, uint64(len(content)), got.Size)
	h := sha256.New()
	n, err := io.Copy(h, r)
	require.NoError(t, err)
	assert.Equal(t, int64(len(content)), n)
	assert.Equal(t, sha256.Sum256(content), [32]byte(h.Sum(nil)))
}

// objectBucket creates an Object Store bucket and returns the stream behind it.
func objectBucket(t *testing.T, bucket string) (*Client, jetstream.Stream) {
	t.Helper()
	_, url := jetStreamServer(t)
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	_, err = js.CreateObjectStore(t.Context(), jetstream.ObjectStoreConfig{Bucket: bucket})
	require.NoError(t, err)
	stream, err := js.Stream(t.Context(), "OBJ_"+bucket)
	require.NoError(t, err)
	return dialClient(t, url), stream
}

func storedMessages(t *testing.T, stream jetstream.Stream) uint64 {
	t.Helper()
	info, err := stream.Info(t.Context())
	require.NoError(t, err)
	return info.State.Msgs
}

func TestOpenObject_ASlowDownloadOutlivesTheRequestTimeout(t *testing.T) {
	t.Parallel()
	c, _ := objectBucket(t, "SLOW")
	content := bytes.Repeat([]byte("natscope"), 64<<10)
	_, err := c.PutObjectStream(t.Context(), "SLOW", entities.ObjectMeta{Name: "o"}, bytes.NewReader(content), -1)
	require.NoError(t, err)

	const requestTimeout = 100 * time.Millisecond
	js, err := jetstream.New(c.conn, jetstream.WithDefaultTimeout(requestTimeout))
	require.NoError(t, err)
	c.jetStream = watchJetStream(js, c.permWatch, c.api)

	r, _, err := c.OpenObject(t.Context(), "SLOW", "o")
	require.NoError(t, err)
	t.Cleanup(func() { _ = r.Close() })
	head := make([]byte, 1024)
	_, err = io.ReadFull(r, head)
	require.NoError(t, err)
	time.Sleep(2 * requestTimeout)
	rest, err := io.ReadAll(r)
	require.NoError(t, err)
	assert.Equal(t, content, append(head, rest...))
}

func TestOpenObject_ADownloadWithoutDataEnds(t *testing.T) {
	t.Parallel()
	c, stream := objectBucket(t, "GONE")
	_, err := c.PutObjectStream(t.Context(), "GONE", entities.ObjectMeta{Name: "o"}, bytes.NewReader([]byte("content")), -1)
	require.NoError(t, err)
	require.NoError(t, stream.Purge(t.Context(), jetstream.WithPurgeSubject("$O.GONE.C.>")))

	const stall = 50 * time.Millisecond
	r, _, err := c.openObject(t.Context(), "GONE", "o", stall)
	require.NoError(t, err)
	_, err = r.Read(make([]byte, 16))
	require.ErrorIs(t, err, errs.ErrNATSTimeout)
	require.NoError(t, r.Close())

	ctx, cancel := context.WithCancel(t.Context())
	r, _, err = c.openObject(ctx, "GONE", "o", stall)
	require.NoError(t, err)
	t.Cleanup(func() { _ = r.Close() })
	cancel()
	_, err = r.Read(make([]byte, 16))
	require.ErrorIs(t, err, context.Canceled)
}

// cancelingReader ends the upload it feeds after some reads, as a client that goes away does.
type cancelingReader struct {
	reads  int
	cancel context.CancelFunc
}

func (r *cancelingReader) Read(p []byte) (int, error) {
	if r.reads--; r.reads == 0 {
		r.cancel()
	}
	return len(p), nil
}

func TestPutObjectStream_ACanceledUploadLeavesNoChunks(t *testing.T) {
	t.Parallel()
	c, stream := objectBucket(t, "PART")
	_, err := c.PutObjectStream(t.Context(), "PART", entities.ObjectMeta{Name: "o"}, bytes.NewReader([]byte("kept")), -1)
	require.NoError(t, err)
	before := storedMessages(t, stream)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	_, err = c.PutObjectStream(ctx, "PART", entities.ObjectMeta{Name: "o"}, &cancelingReader{reads: 5, cancel: cancel}, -1)
	require.ErrorIs(t, err, context.Canceled)
	assert.Equal(t, before, storedMessages(t, stream))

	data, _, err := c.GetObject(t.Context(), "PART", "o")
	require.NoError(t, err)
	assert.Equal(t, "kept", string(data))
}

func TestObjects_DamagedContentIsReported(t *testing.T) {
	t.Parallel()
	c, stream := objectBucket(t, "BAD")
	info, err := putObject(t.Context(), c, "BAD", entities.ObjectMeta{Name: "o"}, []byte("content"))
	require.NoError(t, err)
	meta, err := stream.GetLastMsgForSubject(t.Context(), "$O.BAD.M.>")
	require.NoError(t, err)
	other := sha256.New()
	_, err = c.conn.Request(meta.Subject, bytes.Replace(meta.Data, []byte(info.Digest), []byte(jetstream.GetObjectDigestValue(other)), 1), time.Second)
	require.NoError(t, err)

	r, _, err := c.OpenObject(t.Context(), "BAD", "o")
	require.NoError(t, err)
	t.Cleanup(func() { _ = r.Close() })
	_, err = io.ReadAll(r)
	require.ErrorIs(t, err, errs.ErrObjectDamaged)
	_, _, err = c.GetObject(t.Context(), "BAD", "o")
	require.ErrorIs(t, err, errs.ErrObjectDamaged)
}
