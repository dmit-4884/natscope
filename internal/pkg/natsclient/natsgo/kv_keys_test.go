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

	"github.com/altessa-s/go-atlas-core/collections/slices"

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

func names(list entities.KVKeyList) []string {
	return slices.To(list.Keys, func(k entities.KVKey) string { return k.Name })
}

func TestListKVKeys_ByNameWhateverWasWrittenLast(t *testing.T) {
	t.Parallel()
	c, kv := kvWithKeys(t, "cfg", "limits.monthly", "alpha", "limits.daily", "beta")
	_, err := kv.PutString(t.Context(), "alpha", "again")
	require.NoError(t, err)

	all, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{})
	require.NoError(t, err)
	assert.Equal(t, []string{"alpha", "beta", "limits.daily", "limits.monthly"}, names(all))
	assert.Equal(t, 4, all.Total)

	first, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Limit: 2})
	require.NoError(t, err)
	assert.Equal(t, []string{"alpha", "beta"}, names(first))
	assert.Equal(t, 4, first.Total, "the count goes past the limit")
	assert.False(t, first.Incomplete)
}

func TestListKVKeys_FindsByPatternAndByAPartOfTheName(t *testing.T) {
	t.Parallel()
	c, _ := kvWithKeys(t, "cfg", "orders.1", "orders.2", "Orders.eu.3", "users.1")

	for _, tc := range []struct {
		query entities.KVKeysQuery
		want  []string
	}{
		{entities.KVKeysQuery{Filter: "orders.*"}, []string{"orders.1", "orders.2"}},
		{entities.KVKeysQuery{Contains: "ORDERS"}, []string{"Orders.eu.3", "orders.1", "orders.2"}},
		{entities.KVKeysQuery{Contains: "s.1"}, []string{"orders.1", "users.1"}},
		{entities.KVKeysQuery{Filter: "*.1", Contains: "use"}, []string{"users.1"}},
		{entities.KVKeysQuery{Contains: "nothing"}, nil},
	} {
		got, err := c.ListKVKeys(t.Context(), "cfg", tc.query)
		require.NoError(t, err)
		assert.Equal(t, tc.want, names(got), "%+v", tc.query)
		assert.Equal(t, len(tc.want), got.Total)
	}
}

func TestListKVKeys_ReadsTheNamesAgainOnceTheBucketChanged(t *testing.T) {
	t.Parallel()
	c, kv := kvWithKeys(t, "cfg", "a", "b", "c")
	list := func() []string {
		got, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{})
		require.NoError(t, err)
		return names(got)
	}
	require.Equal(t, []string{"a", "b", "c"}, list())
	kept := c.listedNames.names
	require.Equal(t, []string{"a", "b", "c"}, list())
	assert.Same(t, kept, c.listedNames.names, "an unchanged bucket is read once")

	_, err := kv.PutString(t.Context(), "aa", "v")
	require.NoError(t, err)
	require.Equal(t, []string{"a", "aa", "b", "c"}, list())

	// Gone without a marker, as a key that expires.
	stream, err := c.jetStream.Stream(t.Context(), "KV_cfg")
	require.NoError(t, err)
	require.NoError(t, stream.Purge(t.Context(), jetstream.WithPurgeSubject("$KV.cfg.b")))
	require.Equal(t, []string{"a", "aa", "c"}, list())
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

func TestCollectKVNames_ReleasesTheWatcherWhenCut(t *testing.T) {
	t.Parallel()
	w := newBlockingKeyWatcher(100)

	got, err := collectKVNames(t.Context(), w, 10, time.Minute, time.Minute)

	require.NoError(t, err)
	assert.Len(t, got.keys, 10)
	assert.False(t, got.isComplete)
	select {
	case <-w.done:
	case <-time.After(5 * time.Second):
		t.Fatal("the watcher's sender is still blocked after the listing ended")
	}
}

func TestCollectKVNames_ListsWhatCameInTime(t *testing.T) {
	t.Parallel()
	w := &fakeKeyWatcher{updates: make(chan jetstream.KeyValueEntry, 2)}
	_, err := collectKVNames(t.Context(), w, 10, time.Millisecond, time.Minute)
	require.ErrorIs(t, err, errs.ErrNATSTimeout, "nothing came at all")

	w = &fakeKeyWatcher{updates: make(chan jetstream.KeyValueEntry, 2)}
	w.updates <- fakeKVEntry{key: "b", rev: 1}
	w.updates <- fakeKVEntry{key: "a", rev: 2}
	got, err := collectKVNames(t.Context(), w, 10, time.Minute, 50*time.Millisecond)
	require.NoError(t, err)
	assert.Equal(t, []string{"a", "b"}, names(got.list(entities.KVKeysQuery{})))
	assert.True(t, got.list(entities.KVKeysQuery{}).Incomplete)
}

func TestCollectKVNames_KeepsTheLastRevisionOfAKeyWrittenMeanwhile(t *testing.T) {
	t.Parallel()
	w := &fakeKeyWatcher{updates: make(chan jetstream.KeyValueEntry, 4)}
	w.updates <- fakeKVEntry{key: "k", rev: 1}
	w.updates <- fakeKVEntry{key: "other", rev: 2}
	w.updates <- fakeKVEntry{key: "k", rev: 3, op: jetstream.KeyValueDelete}
	w.updates <- nil

	got, err := collectKVNames(t.Context(), w, 10, time.Minute, time.Minute)

	require.NoError(t, err)
	assert.Equal(t, []string{"other"}, names(got.list(entities.KVKeysQuery{})))
	assert.Equal(t, 2, got.list(entities.KVKeysQuery{IncludeDeleted: true}).Total)
}

func TestListKVKeys_ShowsDeletedKeysOnRequest(t *testing.T) {
	t.Parallel()
	c, kv := kvWithKeys(t, "cfg", "keep", "deleted", "purged")
	require.NoError(t, kv.Delete(t.Context(), "deleted"))
	require.NoError(t, kv.Purge(t.Context(), "purged"))

	got, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{})
	require.NoError(t, err)
	assert.Equal(t, []string{"keep"}, names(got))

	got, err = c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{IncludeDeleted: true})
	require.NoError(t, err)
	assert.Equal(t, []entities.KVKey{{Name: "deleted", Operation: "delete"}, {Name: "keep", Operation: "put"}, {Name: "purged", Operation: "purge"}}, got.Keys)
}

func TestListKVKeys_EmptyBucket(t *testing.T) {
	t.Parallel()
	c, _ := kvWithKeys(t, "cfg")

	got, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{Filter: "x.>"})

	require.NoError(t, err)
	assert.Empty(t, got.Keys)
	assert.NotNil(t, got.Keys)
	assert.Zero(t, got.Total)
	assert.False(t, got.Incomplete)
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
