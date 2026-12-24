// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"encoding/base64"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func kvWithKeys(t *testing.T, bucket string, keys ...string) (*Client, jetstream.KeyValue) {
	t.Helper()
	_, url := jetStreamServer(t)
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	kv, err := js.CreateKeyValue(t.Context(), jetstream.KeyValueConfig{Bucket: bucket})
	require.NoError(t, err)
	for _, k := range keys {
		_, err = kv.PutString(t.Context(), k, "v")
		require.NoError(t, err)
	}
	return dialClient(t, url), kv
}

func TestListKVKeys_FiltersOnTheServer(t *testing.T) {
	t.Parallel()
	c, _ := kvWithKeys(t, "cfg", "orders.1", "orders.2", "orders.eu.3", "users.1")

	got, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Filter: "orders.*", Limit: 10})

	require.NoError(t, err)
	assert.ElementsMatch(t, []string{"orders.1", "orders.2"}, got.Keys)
	assert.False(t, got.Truncated)
}

func TestListKVKeys_EmptyFilterListsEveryKey(t *testing.T) {
	t.Parallel()
	c, _ := kvWithKeys(t, "cfg", "a", "b.c")

	got, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Limit: 10})

	require.NoError(t, err)
	assert.ElementsMatch(t, []string{"a", "b.c"}, got.Keys)
}

func TestListKVKeys_StopsAtTheLimit(t *testing.T) {
	t.Parallel()
	c, _ := kvWithKeys(t, "cfg", "a", "b", "c")

	cut, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Limit: 2})
	require.NoError(t, err)
	assert.Len(t, cut.Keys, 2)
	assert.True(t, cut.Truncated, "a third key exists beyond the limit")

	whole, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Limit: 3})
	require.NoError(t, err)
	assert.Len(t, whole.Keys, 3)
	assert.False(t, whole.Truncated, "every key fits")
}

// blockingKeyWatcher sends its entries the way nats.go does: each send blocks until read, and Updates closes only after
// the sender gets past a pending send.
type blockingKeyWatcher struct {
	updates chan jetstream.KeyValueEntry
	stopped atomic.Bool
	done    chan struct{}
}

func newBlockingKeyWatcher(n int) *blockingKeyWatcher {
	w := &blockingKeyWatcher{updates: make(chan jetstream.KeyValueEntry), done: make(chan struct{})}
	go func() {
		defer close(w.done)
		defer close(w.updates)
		for i := range n {
			w.updates <- fakeKVEntry{key: "k" + strconv.Itoa(i), rev: uint64(i + 1)}
			if w.stopped.Load() {
				return
			}
		}
	}()
	return w
}

func (w *blockingKeyWatcher) Updates() <-chan jetstream.KeyValueEntry { return w.updates }

func (w *blockingKeyWatcher) Stop() error {
	w.stopped.Store(true)
	return nil
}

func TestCollectKVKeys_ReleasesTheWatcherWhenCut(t *testing.T) {
	t.Parallel()
	w := newBlockingKeyWatcher(100)

	got, err := collectKVKeys(t.Context(), w, 10)

	require.NoError(t, err)
	assert.Len(t, got.Keys, 10)
	assert.True(t, got.Truncated)
	select {
	case <-w.done:
	case <-time.After(5 * time.Second):
		t.Fatal("the watcher's sender is still blocked after the listing ended")
	}
}

func TestListKVKeys_DefaultLimitAppliesWhenUnset(t *testing.T) {
	t.Parallel()
	c, _ := kvWithKeys(t, "cfg", "a", "b")

	got, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{})

	require.NoError(t, err)
	assert.Len(t, got.Keys, 2)
	assert.False(t, got.Truncated)
}

func TestListKVKeys_SkipsDeletedKeys(t *testing.T) {
	t.Parallel()
	c, kv := kvWithKeys(t, "cfg", "keep", "gone")
	require.NoError(t, kv.Delete(t.Context(), "gone"))

	got, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Limit: 10})

	require.NoError(t, err)
	assert.Equal(t, []string{"keep"}, got.Keys)
}

func TestListKVKeys_EmptyBucket(t *testing.T) {
	t.Parallel()
	c, _ := kvWithKeys(t, "cfg")

	got, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Filter: "x.>", Limit: 10})

	require.NoError(t, err)
	assert.Empty(t, got.Keys)
	assert.NotNil(t, got.Keys)
	assert.False(t, got.Truncated)
}

func TestListKVKeys_RejectsAnInvalidFilter(t *testing.T) {
	t.Parallel()
	c, _ := kvWithKeys(t, "cfg", "a")

	for _, filter := range []string{"a.>.b", ".a", "a b", "a..b"} {
		_, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Filter: filter, Limit: 10})
		var verr *errs.NATSValidationError
		assert.ErrorAs(t, err, &verr, filter)
	}
}

// TestRemoveKVKey_RefusesAValueNobodyHasSeen deletes and purges a key that somebody changed after it was read.
func TestRemoveKVKey_RefusesAValueNobodyHasSeen(t *testing.T) {
	t.Parallel()
	for _, key := range []string{"k", "ключ"} {
		t.Run(key, func(t *testing.T) {
			t.Parallel()
			_, url := jetStreamServer(t)
			c := dialClient(t, url)
			js := rawJetStream(t, url)
			_, err := js.CreateKeyValue(t.Context(), jetstream.KeyValueConfig{Bucket: "B", History: 5})
			require.NoError(t, err)
			put := func(value string) {
				_, err := js.Publish(t.Context(), "$KV.B."+key, []byte(value))
				require.NoError(t, err)
			}
			put("seen")
			seen, err := c.GetKVKey(t.Context(), "B", key)
			require.NoError(t, err)
			put("foreign")

			require.ErrorIs(t, c.DeleteKVKey(t.Context(), "B", key, seen.Revision), errs.ErrKeyChanged)
			require.ErrorIs(t, c.PurgeKVKey(t.Context(), "B", key, seen.Revision), errs.ErrKeyChanged)
			current, err := c.GetKVKey(t.Context(), "B", key)
			require.NoError(t, err)
			assert.Equal(t, base64.StdEncoding.EncodeToString([]byte("foreign")), current.Value)

			require.NoError(t, c.DeleteKVKey(t.Context(), "B", key, current.Revision))
			_, err = c.GetKVKey(t.Context(), "B", key)
			require.ErrorIs(t, err, errs.ErrKeyNotFound)
			history, err := c.GetKVKeyHistory(t.Context(), "B", key)
			require.NoError(t, err)
			require.Len(t, history, 3)
			assert.Equal(t, "delete", history[2].Operation)

			require.NoError(t, c.PurgeKVKey(t.Context(), "B", key, 0))
			history, err = c.GetKVKeyHistory(t.Context(), "B", key)
			require.NoError(t, err)
			require.Len(t, history, 1)
			assert.Equal(t, "purge", history[0].Operation)
		})
	}
}

func TestPutKVKey_NamesTheLimitAValueIsOver(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateKVBucket(t.Context(), entities.KVBucketConfig{Bucket: "B", MaxValueSize: 100})
	require.NoError(t, err)

	_, err = c.PutKVKey(t.Context(), "B", "k", make([]byte, 200), 0)
	require.ErrorIs(t, err, errs.ErrNATSInvalidArgument)
	require.EqualError(t, err, `the value of "k" takes 200 B and the bucket accepts up to 100 B with the headers (Max Value Size in its settings)`)

	_, err = c.CreateKVKey(t.Context(), "B", "k", make([]byte, 2<<20), 0)
	require.EqualError(t, err, "the value takes 2 MB and this NATS server accepts messages of up to 1 MB (max_payload in its configuration)")
}
