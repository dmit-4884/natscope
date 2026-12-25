// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"io"
	"strconv"
	"sync"
	"testing"
	"testing/iotest"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

const updateRounds = 15

// together runs the calls at the same time and requires each to succeed.
func together(t *testing.T, calls ...func() error) {
	t.Helper()
	var wg sync.WaitGroup
	for _, call := range calls {
		wg.Go(func() { assert.NoError(t, call()) })
	}
	wg.Wait()
}

func TestUpdateStream_ConcurrentUpdatesOfDifferentSettingsAllLast(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)

	for i := range updateRounds {
		update := func(req entities.StreamUpdateRequest) func() error {
			return func() error { _, err := c.UpdateStream(t.Context(), "S", req); return err }
		}
		together(t,
			update(entities.StreamUpdateRequest{Description: new(strconv.Itoa(i))}),
			update(entities.StreamUpdateRequest{MaxMsgs: new(int64(1000 + i))}),
			update(entities.StreamUpdateRequest{MaxBytes: new(int64(1<<20 + i))}),
		)
		info, err := c.GetStreamInfo(t.Context(), "S")
		require.NoError(t, err)
		assert.Equal(t, strconv.Itoa(i), info.Config.Description)
		assert.Equal(t, int64(1000+i), info.Config.MaxMsgs)
		assert.Equal(t, int64(1<<20+i), info.Config.MaxBytes)
	}
}

func TestUpdateConsumer_ConcurrentUpdatesOfDifferentSettingsAllLast(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	_, err = c.CreateConsumer(t.Context(), "S", entities.ConsumerCreateRequest{Name: "c"})
	require.NoError(t, err)

	for i := range updateRounds {
		update := func(req entities.ConsumerUpdateRequest) func() error {
			return func() error { _, err := c.UpdateConsumer(t.Context(), "S", "c", req); return err }
		}
		together(t,
			update(entities.ConsumerUpdateRequest{Description: new(strconv.Itoa(i))}),
			update(entities.ConsumerUpdateRequest{MaxAckPending: new(100 + i)}),
			func() error {
				_, err := c.PauseConsumer(t.Context(), "S", "c", time.Now().Add(time.Hour).Format(time.RFC3339))
				return err
			},
		)
		consumers, err := c.GetStreamConsumers(t.Context(), "S")
		require.NoError(t, err)
		require.Len(t, consumers, 1)
		assert.Equal(t, strconv.Itoa(i), consumers[0].Config.Description)
		assert.Equal(t, 100+i, consumers[0].Config.MaxAckPending)
		assert.True(t, consumers[0].Paused)
		_, err = c.ResumeConsumer(t.Context(), "S", "c")
		require.NoError(t, err)
	}
}

func TestPutObject_WaitsForAnotherUploadOnlyAsLongAsItsContext(t *testing.T) {
	t.Parallel()
	c, _ := objectBucket(t, "B")
	stalled, feed := io.Pipe()
	first := make(chan error, 1)
	go func() {
		_, err := c.PutObjectStream(t.Context(), "B", entities.ObjectMeta{Name: "o"}, stalled, -1)
		first <- err
	}()
	_, err := feed.Write([]byte("part"))
	require.NoError(t, err)

	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()
	_, err = putObject(ctx, c, "B", entities.ObjectMeta{Name: "o"}, []byte("second"))
	require.ErrorIs(t, err, errs.ErrObjectUploadRunning)

	gone, leave := context.WithCancel(t.Context())
	leave()
	_, err = c.PutObjectStream(gone, "B", entities.ObjectMeta{Name: "o"}, stalled, -1)
	require.ErrorIs(t, err, context.Canceled)

	_, err = putObject(t.Context(), c, "B", entities.ObjectMeta{Name: "other"}, []byte("v"))
	require.NoError(t, err, "other objects are not held up")

	require.NoError(t, feed.Close())
	require.NoError(t, <-first)
	_, err = putObject(t.Context(), c, "B", entities.ObjectMeta{Name: "o"}, []byte("second"))
	require.NoError(t, err)
}

func TestPutObjectStream_ABodyCutShortCountsAsCanceled(t *testing.T) {
	t.Parallel()
	c, stream := objectBucket(t, "B")
	before := storedMessages(t, stream)
	body := io.MultiReader(io.LimitReader(zeros{}, 300_000), iotest.ErrReader(io.ErrUnexpectedEOF))

	_, err := c.PutObjectStream(t.Context(), "B", entities.ObjectMeta{Name: "o"}, body, 900_000)

	require.ErrorIs(t, err, context.Canceled)
	assert.Equal(t, before, storedMessages(t, stream))
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) { clear(p); return len(p), nil }

// TestScanMessages_ACallerThatLeavesKeepsNoConsumer cancels searches at the moment their consumer is being created.
func TestScanMessages_ACallerThatLeavesKeepsNoConsumer(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	stream, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	for range 10 {
		_, err = js.Publish(t.Context(), "s.a", []byte("x"))
		require.NoError(t, err)
	}

	for i := range 100 {
		ctx, cancel := context.WithTimeout(t.Context(), time.Duration(i*10)*time.Microsecond)
		for _, err := range c.ScanMessages(ctx, "S", entities.ScanOptions{FromSeq: 1, ToSeq: 10, FetchMethod: fetchMethodConsumer}) {
			if err != nil {
				break
			}
		}
		cancel()
	}

	require.EventuallyWithT(t, func(collect *assert.CollectT) {
		info, err := stream.Info(t.Context())
		require.NoError(collect, err)
		assert.Zero(collect, info.State.Consumers)
	}, 5*time.Second, 50*time.Millisecond)
}

// TestGetStreamInfo_CountsTheConsumersOfTheUsers reads the count while natscope reads the stream through one of its own.
func TestGetStreamInfo_CountsTheConsumersOfTheUsers(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	stream, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	_, err = stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: "theirs"})
	require.NoError(t, err)
	_, err = js.Publish(t.Context(), "s.a", []byte("x"))
	require.NoError(t, err)

	seen := 0
	for _, err := range c.ScanMessages(t.Context(), "S", entities.ScanOptions{FromSeq: 1, ToSeq: 1, FetchMethod: fetchMethodConsumer}) {
		require.NoError(t, err)
		seen++
		raw, err := stream.Info(t.Context())
		require.NoError(t, err)
		require.Equal(t, 2, raw.State.Consumers, "the server counts both")
		info, err := c.GetStreamInfo(t.Context(), "S")
		require.NoError(t, err)
		assert.Equal(t, 1, info.State.Consumers)
		list, err := c.ListStreams(t.Context())
		require.NoError(t, err)
		assert.Equal(t, 1, list[0].State.Consumers)
	}
	assert.Equal(t, 1, seen)
}

// TestConfigChanges_OfOneStreamOrConsumerWaitForEachOther holds the lock of a configuration and starts every call that
// reads it and writes it back.
func TestConfigChanges_OfOneStreamOrConsumerWaitForEachOther(t *testing.T) {
	t.Parallel()
	c, _ := objectBucket(t, "B")
	_, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	_, err = c.CreateConsumer(t.Context(), "S", entities.ConsumerCreateRequest{Name: "c"})
	require.NoError(t, err)
	_, err = c.CreateKVBucket(t.Context(), entities.KVBucketConfig{Bucket: "B"})
	require.NoError(t, err)

	const consumerKey = "S\x00c"
	calls := []struct {
		name string
		key  string
		call func(ctx context.Context) error
	}{
		{"PauseConsumer", consumerKey, func(ctx context.Context) error {
			_, err := c.PauseConsumer(ctx, "S", "c", time.Now().Add(time.Hour).Format(time.RFC3339))
			return err
		}},
		{"ResumeConsumer", consumerKey, func(ctx context.Context) error { _, err := c.ResumeConsumer(ctx, "S", "c"); return err }},
		{"UpdateConsumer", consumerKey, func(ctx context.Context) error {
			_, err := c.UpdateConsumer(ctx, "S", "c", entities.ConsumerUpdateRequest{Description: new("d")})
			return err
		}},
		{"UpdateStream", "S", func(ctx context.Context) error {
			_, err := c.UpdateStream(ctx, "S", entities.StreamUpdateRequest{Description: new("d")})
			return err
		}},
		{"SealStream", "S", func(ctx context.Context) error { _, err := c.SealStream(ctx, "S"); return err }},
		{"UpdateStream of a bucket", "KV_B", func(ctx context.Context) error {
			_, err := c.UpdateStream(ctx, "KV_B", entities.StreamUpdateRequest{Description: new("d")})
			return err
		}},
		{"UpdateKVBucket", "KV_B", func(ctx context.Context) error {
			_, err := c.UpdateKVBucket(ctx, "B", entities.KVBucketUpdateRequest{History: new(uint32(2))})
			return err
		}},
		{"SealObjectBucket", "OBJ_B", func(ctx context.Context) error { return c.SealObjectBucket(ctx, "B") }},
	}
	for _, tt := range calls {
		unlock, err := c.configLocks.Lock(t.Context(), tt.key)
		require.NoError(t, err)
		ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
		require.ErrorIs(t, tt.call(ctx), errs.ErrNATSTimeout, "%s goes on while another change runs", tt.name)
		cancel()
		unlock()
		require.NoError(t, tt.call(t.Context()), tt.name)
	}
}
