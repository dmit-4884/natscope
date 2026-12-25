// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/services/nats/clienttest"
)

type fakeKVWatch struct {
	natsclient.KVReader
	changes chan entities.KVChange
	err     error
	bucket  string
	filter  string

	mu        sync.Mutex
	info      entities.KVBucketInfo
	bucketErr error
}

func (f *fakeKVWatch) WatchKV(_ context.Context, bucket, filter string) (<-chan entities.KVChange, error) {
	f.bucket, f.filter = bucket, filter
	return f.changes, f.err
}

func (f *fakeKVWatch) GetKVBucket(context.Context, string) (*entities.KVBucketInfo, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return new(f.info), f.bucketErr
}

func (f *fakeKVWatch) setBucket(info entities.KVBucketInfo) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.info = info
}

func (f *fakeKVWatch) setBucketErr(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.bucketErr = err
}

type emitted struct {
	mu     sync.Mutex
	events []entities.KVWatchEvent
}

func (e *emitted) emit(ev entities.KVWatchEvent) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.events = append(e.events, ev)
	return nil
}

func (e *emitted) all() []entities.KVChange {
	e.mu.Lock()
	defer e.mu.Unlock()
	var out []entities.KVChange
	for _, ev := range e.events {
		out = append(out, ev.Changes...)
	}
	return out
}

func (e *emitted) last() entities.KVWatchEvent {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.events[len(e.events)-1]
}

func kvWatchService(kv *fakeKVWatch) *Service {
	return kvWatchServiceOver(&fakeSubscriber{}, kv)
}

func kvWatchServiceOver(link *fakeSubscriber, kv *fakeKVWatch) *Service {
	return New(nil, link, clienttest.Always[natsclient.KVReader](kv), fakeCodec{}, fakeSettings{})
}

func TestWatchKV_BatchesChangesAndCutsLongValues(t *testing.T) {
	t.Parallel()
	kv := &fakeKVWatch{changes: make(chan entities.KVChange)}
	ctx, cancel := context.WithCancel(t.Context())
	out := &emitted{}
	done := make(chan error, 1)
	go func() {
		done <- kvWatchService(kv).WatchKV(ctx, &entities.KVWatchRequest{ConnectionID: "c", Bucket: "cfg", Filter: "a.*"}, out.emit)
	}()

	long := bytes.Repeat([]byte("x"), 2000)
	kv.changes <- entities.KVChange{Key: "a.1", Operation: "put", Value: []byte("v"), Size: 1}
	kv.changes <- entities.KVChange{Key: "a.2", Operation: "put", Value: long, Size: len(long)}

	require.Eventually(t, func() bool { return len(out.all()) == 2 }, 2*time.Second, 20*time.Millisecond)
	got := out.all()
	assert.Equal(t, "a.1", got[0].Key)
	assert.Len(t, got[1].Value, kvWatchValueBytes)
	assert.Equal(t, 2000, got[1].Size, "the size stays the size of the whole value")
	assert.Equal(t, "cfg", kv.bucket)
	assert.Equal(t, "a.*", kv.filter)

	cancel()
	assert.NoError(t, <-done, "a watch the caller ends is not an error")
}

func TestWatchKV_ConfirmsTheWatchWithAnEmptyFirstBatch(t *testing.T) {
	t.Parallel()
	kv := &fakeKVWatch{changes: make(chan entities.KVChange)}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	first := make(chan entities.KVWatchEvent, 1)
	go func() {
		_ = kvWatchService(kv).WatchKV(ctx, &entities.KVWatchRequest{Bucket: "cfg"}, func(ev entities.KVWatchEvent) error {
			select {
			case first <- ev:
			default:
			}
			return nil
		})
	}()

	select {
	case ev := <-first:
		assert.Empty(t, ev.Changes)
		assert.False(t, ev.Offline)
	case <-time.After(time.Second):
		t.Fatal("the watch sent nothing before the first change")
	}
}

func TestWatchKV_ReportsAWatchTheConnectionDropped(t *testing.T) {
	t.Parallel()
	kv := &fakeKVWatch{changes: make(chan entities.KVChange, 1)}
	out := &emitted{}
	kv.changes <- entities.KVChange{Key: "a", Operation: "put"}
	close(kv.changes)

	err := kvWatchService(kv).WatchKV(t.Context(), &entities.KVWatchRequest{Bucket: "cfg"}, out.emit)

	require.ErrorIs(t, err, errs.ErrNATSConnectionClosed)
	assert.Len(t, out.all(), 1, "changes seen before the drop still go out")
}

func TestWatchKV_StopsWhenEmitFails(t *testing.T) {
	t.Parallel()
	kv := &fakeKVWatch{changes: make(chan entities.KVChange, 1)}
	kv.changes <- entities.KVChange{Key: "a", Operation: "put"}
	boom := errors.New("client gone")

	err := kvWatchService(kv).WatchKV(t.Context(), &entities.KVWatchRequest{Bucket: "cfg"}, func(entities.KVWatchEvent) error { return boom })

	require.ErrorIs(t, err, boom)
}

func TestWatchKV_PassesOnAWatchThatCannotStart(t *testing.T) {
	t.Parallel()
	kv := &fakeKVWatch{err: errs.ErrBucketNotFound}

	err := kvWatchService(kv).WatchKV(t.Context(), &entities.KVWatchRequest{Bucket: "missing"}, (&emitted{}).emit)

	require.ErrorIs(t, err, errs.ErrBucketNotFound)
}

func TestWatchKV_ReportsTheBucketStreamOfflineAndBack(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		kv := &fakeKVWatch{changes: make(chan entities.KVChange)}
		ctx, cancel := context.WithCancel(t.Context())
		out := &emitted{}
		done := make(chan error, 1)
		go func() {
			done <- kvWatchService(kv).WatchKV(ctx, &entities.KVWatchRequest{Bucket: "cfg"}, out.emit)
		}()

		kv.setBucketErr(&errs.NATSAPIError{Code: 500, ErrorCode: 10118, Description: "stream is offline"})
		time.Sleep(kvHealthInterval + time.Second)
		synctest.Wait()
		assert.True(t, out.last().Offline, "the watch says its bucket's stream is out of reach")

		kv.setBucketErr(nil)
		time.Sleep(kvHealthInterval)
		synctest.Wait()
		assert.False(t, out.last().Offline, "the watch says the stream is back")
		assert.Empty(t, out.last().Changes)

		cancel()
		assert.NoError(t, <-done)
	})
}

func TestWatchKV_StaysOnlineWhenAHealthCheckFailsForAnotherReason(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		kv := &fakeKVWatch{changes: make(chan entities.KVChange)}
		ctx, cancel := context.WithCancel(t.Context())
		out := &emitted{}
		done := make(chan error, 1)
		go func() {
			done <- kvWatchService(kv).WatchKV(ctx, &entities.KVWatchRequest{Bucket: "cfg"}, out.emit)
		}()

		kv.setBucketErr(errs.ErrNATSTimeout)
		time.Sleep(2 * kvHealthInterval)
		synctest.Wait()

		require.Len(t, out.events, 1, "only the confirming frame was sent")
		cancel()
		assert.NoError(t, <-done)
	})
}

func TestWatchKV_ReportsTheLinkDownAndBack(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		kv, link := &fakeKVWatch{changes: make(chan entities.KVChange)}, &fakeSubscriber{}
		ctx, cancel := context.WithCancel(t.Context())
		out := &emitted{}
		done := make(chan error, 1)
		go func() {
			done <- kvWatchServiceOver(link, kv).WatchKV(ctx, &entities.KVWatchRequest{Bucket: "cfg"}, out.emit)
		}()

		kv.changes <- entities.KVChange{Key: "a", Operation: "put"}
		link.down.Store(true)
		kv.setBucketErr(errs.ErrNATSConnectionClosed)
		time.Sleep(3 * batchInterval)
		synctest.Wait()
		offline := entities.KVWatchEvent{Changes: []entities.KVChange{}, Offline: true}
		require.Len(t, out.events, 4)
		assert.Len(t, out.events[1].Changes, 1, "the change seen before the drop goes out first")
		assert.Equal(t, offline, out.events[2])
		assert.Equal(t, offline, out.events[3], "the event that follows a batch keeps the state")

		time.Sleep(2 * kvHealthInterval)
		synctest.Wait()
		require.Len(t, out.events, 4, "a link that stays down is reported once")

		link.down.Store(false)
		kv.setBucketErr(nil)
		time.Sleep(kvHealthInterval)
		synctest.Wait()
		require.Len(t, out.events, 5)
		assert.Equal(t, entities.KVWatchEvent{Changes: []entities.KVChange{}}, out.events[4])

		cancel()
		assert.NoError(t, <-done)
	})
}

func TestWatchKV_AsksToReadTheKeysAgainWhenRevisionsLeftUnseen(t *testing.T) {
	t.Parallel()
	expiring := entities.KVBucketInfo{Values: 5, LastRevision: 5, TTL: time.Minute}
	for name, tc := range map[string]struct {
		before, now entities.KVBucketInfo
		want        bool
	}{
		"nothing happened":                   {before: expiring, now: expiring},
		"a key expired":                      {before: expiring, now: entities.KVBucketInfo{Values: 4, LastRevision: 5, TTL: time.Minute}, want: true},
		"one expired, another came":          {before: expiring, now: entities.KVBucketInfo{Values: 5, LastRevision: 6, TTL: time.Minute}, want: true},
		"only new ones in an expiring one":   {before: expiring, now: entities.KVBucketInfo{Values: 7, LastRevision: 7, TTL: time.Minute}},
		"markers tell about expired keys":    {before: expiring, now: entities.KVBucketInfo{Values: 5, LastRevision: 6, TTL: time.Minute, LimitMarkerTTL: time.Second}},
		"a new revision replaced the oldest": {before: entities.KVBucketInfo{Values: 5, LastRevision: 5}, now: entities.KVBucketInfo{Values: 5, LastRevision: 6}},
		"somebody cleared the bucket":        {before: entities.KVBucketInfo{Values: 5, LastRevision: 5}, now: entities.KVBucketInfo{Values: 0, LastRevision: 5}, want: true},
		"the bucket was created again":       {before: entities.KVBucketInfo{Values: 1, LastRevision: 5}, now: entities.KVBucketInfo{Values: 2, LastRevision: 2}, want: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				kv := &fakeKVWatch{changes: make(chan entities.KVChange), info: tc.before}
				ctx, cancel := context.WithCancel(t.Context())
				out := &emitted{}
				done := make(chan error, 1)
				go func() {
					done <- kvWatchService(kv).WatchKV(ctx, &entities.KVWatchRequest{Bucket: "cfg"}, out.emit)
				}()
				synctest.Wait()

				kv.setBucket(tc.now)
				time.Sleep(3 * kvHealthInterval)
				synctest.Wait()

				if tc.want {
					require.Len(t, out.events, 2, "it asks once")
					assert.True(t, out.last().Reread)
				} else {
					require.Len(t, out.events, 1)
				}
				cancel()
				assert.NoError(t, <-done)
			})
		})
	}
}

func TestWatchKV_EndsWhenTheBucketIsDeleted(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		kv := &fakeKVWatch{changes: make(chan entities.KVChange)}
		done := make(chan error, 1)
		go func() {
			done <- kvWatchService(kv).WatchKV(t.Context(), &entities.KVWatchRequest{Bucket: "cfg"}, (&emitted{}).emit)
		}()

		kv.setBucketErr(errors.Join(errs.ErrBucketNotFound, errs.ErrStreamNotFound))
		time.Sleep(kvHealthInterval)
		synctest.Wait()

		select {
		case err := <-done:
			require.ErrorIs(t, err, errs.ErrBucketNotFound)
		default:
			t.Fatal("the watch of a deleted bucket goes on")
		}
	})
}

func TestWatchKV_CutsALongTextBetweenCharacters(t *testing.T) {
	t.Parallel()
	kv := &fakeKVWatch{changes: make(chan entities.KVChange, 1)}
	text := "x" + strings.Repeat("\u0436", kvWatchValueBytes)
	kv.changes <- entities.KVChange{Key: "a", Operation: "put", Value: []byte(text), Size: len(text)}
	close(kv.changes)
	out := &emitted{}

	err := kvWatchService(kv).WatchKV(t.Context(), &entities.KVWatchRequest{Bucket: "cfg"}, out.emit)

	require.ErrorIs(t, err, errs.ErrNATSConnectionClosed)
	require.Len(t, out.all(), 1)
	assert.Equal(t, text[:kvWatchValueBytes-1], string(out.all()[0].Value))
}
