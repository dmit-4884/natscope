// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"bytes"
	"context"
	"io"
	"strings"
	"sync"
	"testing"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// limitedBucket creates the bucket B of maxBytes and returns it with the stream behind it.
func limitedBucket(t *testing.T, maxBytes int64) (*Client, jetstream.ObjectStore, jetstream.Stream) {
	t.Helper()
	_, url := jetStreamServer(t)
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	store, err := js.CreateObjectStore(t.Context(), jetstream.ObjectStoreConfig{Bucket: "B", MaxBytes: maxBytes})
	require.NoError(t, err)
	stream, err := js.Stream(t.Context(), objectStreamPrefix+"B")
	require.NoError(t, err)
	return dialClient(t, url), store, stream
}

func putObject(ctx context.Context, c *Client, bucket string, meta entities.ObjectMeta, data []byte) (*entities.ObjectInfo, error) {
	return c.PutObjectStream(ctx, bucket, meta, bytes.NewReader(data), int64(len(data)))
}

func put(t *testing.T, c *Client, meta entities.ObjectMeta, content []byte, size int64) error {
	t.Helper()
	_, err := c.PutObjectStream(t.Context(), "B", meta, bytes.NewReader(content), size)
	return err
}

func requireObject(t *testing.T, store jetstream.ObjectStore, name string, want []byte) {
	t.Helper()
	got, err := store.GetBytes(t.Context(), name)
	require.NoError(t, err)
	require.True(t, bytes.Equal(want, got), "%d bytes, want %d", len(got), len(want))
}

func TestPutObject_AFailedOverwriteKeepsTheObject(t *testing.T) {
	t.Parallel()
	old, next := bytes.Repeat([]byte("a"), 60_000), bytes.Repeat([]byte("b"), 60_000)
	object := entities.ObjectMeta{Name: "o"}
	large := entities.ObjectMeta{Name: "o", Metadata: map[string]string{"note": strings.Repeat("n", 30_000)}}
	tests := []struct {
		name    string
		meta    entities.ObjectMeta
		content []byte
		size    int64
	}{
		{"fits only without the old one", object, next, 60_000},
		{"fits only without the old one, unknown length", object, next, -1},
		{"some chunks fit, unknown length", object, bytes.Repeat([]byte("b"), 3*objectChunkSize), -1},
		{"the content fits, its metadata does not", large, next[:20_000], 20_000},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			c, store, stream := limitedBucket(t, 100_000)
			require.NoError(t, put(t, c, object, old, int64(len(old))))
			before := storedMessages(t, stream)

			err := put(t, c, tt.meta, tt.content, tt.size)

			require.ErrorIs(t, err, errs.ErrObjectBucketCapacityExceeded)
			requireObject(t, store, "o", old)
			assert.Equal(t, before, storedMessages(t, stream), "nothing of the refused version stays")
		})
	}
}

func TestPutObject_StoresWhatNATSClientsRead(t *testing.T) {
	t.Parallel()
	c, store, stream := limitedBucket(t, -1)
	content := bytes.Repeat([]byte("natscope"), objectChunkSize/4+1)
	meta := entities.ObjectMeta{
		Name: "a b/c", Description: "about", Headers: map[string][]string{"X-Kind": {"dump"}}, Metadata: map[string]string{"k": "v"},
	}

	for _, data := range [][]byte{[]byte("first"), content} {
		info, err := putObject(t.Context(), c, "B", meta, data)
		require.NoError(t, err)
		requireObject(t, store, meta.Name, data)

		stored, err := store.GetInfo(t.Context(), meta.Name)
		require.NoError(t, err)
		assert.Equal(t, stored.Digest, info.Digest)
		assert.Equal(t, uint64(len(data)), stored.Size)
		assert.Equal(t, uint32(len(data)/objectChunkSize+1), stored.Chunks)
		assert.Equal(t, "about", stored.Description)
		assert.Equal(t, nats.Header{"X-Kind": {"dump"}}, stored.Headers)
		assert.Equal(t, map[string]string{"k": "v"}, stored.Metadata)
	}
	assert.EqualValues(t, 4, storedMessages(t, stream), "three chunks and the metadata, without the replaced version")

	_, err := putObject(t.Context(), c, "B", entities.ObjectMeta{Name: "empty"}, nil)
	require.NoError(t, err)
	requireObject(t, store, "empty", nil)
}

func TestPutObject_CreateReplacesNothing(t *testing.T) {
	t.Parallel()
	c, store, stream := limitedBucket(t, -1)
	object := entities.ObjectMeta{Name: "o", Create: true}

	require.NoError(t, put(t, c, object, []byte("first"), 5))
	before := storedMessages(t, stream)
	require.ErrorIs(t, put(t, c, object, []byte("second"), -1), errs.ErrObjectAlreadyExists)
	requireObject(t, store, "o", []byte("first"))

	require.NoError(t, store.Delete(t.Context(), "o"))
	require.NoError(t, put(t, c, object, []byte("third"), 5), "a deleted object does not count")
	requireObject(t, store, "o", []byte("third"))
	assert.Equal(t, before, storedMessages(t, stream))
}

// hookReader runs hook before its first read.
type hookReader struct {
	io.Reader
	hook func()
}

func (r *hookReader) Read(p []byte) (int, error) {
	if hook := r.hook; hook != nil {
		r.hook = nil
		hook()
	}
	return r.Reader.Read(p)
}

func TestPutObject_CreateSeesAnObjectStoredMeanwhile(t *testing.T) {
	t.Parallel()
	c, store, stream := limitedBucket(t, -1)
	body := &hookReader{Reader: strings.NewReader("late"), hook: func() {
		_, err := store.PutString(t.Context(), "o", "theirs")
		assert.NoError(t, err)
	}}

	_, err := c.PutObjectStream(t.Context(), "B", entities.ObjectMeta{Name: "o", Create: true}, body, 4)

	require.ErrorIs(t, err, errs.ErrObjectAlreadyExists)
	requireObject(t, store, "o", []byte("theirs"))
	assert.EqualValues(t, 2, storedMessages(t, stream))
}

func TestPutObject_RefusesAnIDTheBucketHolds(t *testing.T) {
	t.Parallel()
	const id = "0123456789abcdef0123456789abcdef"
	content, other := bytes.Repeat([]byte("a"), 300_000), bytes.Repeat([]byte("b"), 200_000)
	tests := []struct {
		name  string
		first []byte
		again entities.ObjectMeta
	}{
		{"a script that lost the answer sends the upload again", content, entities.ObjectMeta{Name: "o", NUID: id}},
		{"an empty object has no chunks to find", nil, entities.ObjectMeta{Name: "o", NUID: id}},
		{"the version to replace gives its own id", content, entities.ObjectMeta{Name: "o", NUID: id, Replaces: id}},
		{"another object has the id", content, entities.ObjectMeta{Name: "second", NUID: id, Create: true}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			c, store, stream := limitedBucket(t, 10<<20)
			require.NoError(t, put(t, c, entities.ObjectMeta{Name: "o", NUID: id}, tt.first, int64(len(tt.first))))
			before := storedMessages(t, stream)

			require.ErrorIs(t, put(t, c, tt.again, other, int64(len(other))), errs.ErrObjectUploadIDTaken)

			requireObject(t, store, "o", tt.first)
			assert.Equal(t, before, storedMessages(t, stream))
		})
	}

	t.Run("two objects at once", func(t *testing.T) {
		t.Parallel()
		c, store, _ := limitedBucket(t, 10<<20)
		results := map[string]error{}
		var mu sync.Mutex
		var group sync.WaitGroup
		for _, name := range []string{"first", "second"} {
			group.Go(func() {
				err := put(t, c, entities.ObjectMeta{Name: name, NUID: id}, content, int64(len(content)))
				mu.Lock()
				defer mu.Unlock()
				results[name] = err
			})
		}
		group.Wait()

		stored := "first"
		if results[stored] != nil {
			stored = "second"
		}
		require.NoError(t, results[stored])
		requireObject(t, store, stored, content)
		delete(results, stored)
		for _, err := range results {
			require.ErrorIs(t, err, errs.ErrObjectUploadIDTaken)
		}
	})
}

func TestPutObject_ReplacesOnlyTheVersionTheCallerNamed(t *testing.T) {
	t.Parallel()
	c, store, stream := limitedBucket(t, -1)
	_, err := store.Put(t.Context(), jetstream.ObjectMeta{
		Name: "o", Description: "owner: ops", Headers: nats.Header{"X-Team": {"core"}}, Metadata: map[string]string{"a": "b"},
	}, strings.NewReader("first"))
	require.NoError(t, err)
	seen, err := store.GetInfo(t.Context(), "o")
	require.NoError(t, err)

	require.NoError(t, put(t, c, entities.ObjectMeta{Name: "o", Replaces: seen.NUID}, []byte("mine"), 4))

	replaced, err := store.GetInfo(t.Context(), "o")
	require.NoError(t, err)
	assert.Equal(t, seen.ObjectMeta, replaced.ObjectMeta, "only the content is new")
	require.ErrorIs(t, put(t, c, entities.ObjectMeta{Name: "o", Replaces: seen.NUID}, []byte("late"), 4), errs.ErrObjectChanged)
	require.ErrorIs(t, put(t, c, entities.ObjectMeta{Name: "new", Replaces: seen.NUID}, []byte("late"), 4), errs.ErrObjectChanged)

	// Somebody replaces the object while this upload is on its way.
	body := &hookReader{Reader: strings.NewReader("late"), hook: func() {
		_, err := store.PutString(t.Context(), "o", "theirs")
		assert.NoError(t, err)
	}}
	_, err = c.PutObjectStream(t.Context(), "B", entities.ObjectMeta{Name: "o", Replaces: replaced.NUID}, body, 4)
	require.ErrorIs(t, err, errs.ErrObjectChanged)
	requireObject(t, store, "o", []byte("theirs"))
	assert.EqualValues(t, 2, storedMessages(t, stream), "no chunks are left behind")
}

// silentJetStream takes the answer to a publish away; without stored, the message goes on its way later.
type silentJetStream struct {
	jetstream.JetStream
	stored bool
	late   *nats.Msg
}

func (s *silentJetStream) PublishMsg(ctx context.Context, msg *nats.Msg, opts ...jetstream.PublishOpt) (*jetstream.PubAck, error) {
	s.late = msg
	if s.stored {
		if _, err := s.JetStream.PublishMsg(ctx, msg, opts...); err != nil {
			return nil, err
		}
	}
	return nil, errs.ErrNATSTimeout
}

func TestPutObject_AnUnansweredEndLosesNoVersion(t *testing.T) {
	t.Parallel()

	t.Run("the metadata was stored", func(t *testing.T) {
		t.Parallel()
		c, store, stream := limitedBucket(t, -1)
		require.NoError(t, put(t, c, entities.ObjectMeta{Name: "o"}, []byte("first"), 5))
		before := storedMessages(t, stream)
		c.jetStream = &silentJetStream{JetStream: c.jetStream, stored: true}

		require.NoError(t, put(t, c, entities.ObjectMeta{Name: "o"}, []byte("second"), 6))

		requireObject(t, store, "o", []byte("second"))
		assert.Equal(t, before, storedMessages(t, stream))
	})

	t.Run("the metadata arrives later", func(t *testing.T) {
		t.Parallel()
		c, store, _ := limitedBucket(t, -1)
		require.NoError(t, put(t, c, entities.ObjectMeta{Name: "o"}, []byte("first"), 5))
		silent := &silentJetStream{JetStream: c.jetStream}
		c.jetStream = silent

		require.ErrorIs(t, put(t, c, entities.ObjectMeta{Name: "o"}, []byte("second"), 6), errs.ErrNATSTimeout)

		requireObject(t, store, "o", []byte("first"))
		_, err := silent.JetStream.PublishMsg(t.Context(), silent.late)
		require.NoError(t, err)
		requireObject(t, store, "o", []byte("second"))
	})
}
