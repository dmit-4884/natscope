// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"math"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/history/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
)

// saveEntries stores one entry per init function, a second apart, and names each subject after its place.
func saveEntries(t *testing.T, storage *sqlite.Storage, first int, inits ...func(*entities.PublishHistory)) {
	t.Helper()
	for i, init := range inits {
		in := entities.PublishHistoryNew(init)
		in.Subject = strconv.Itoa(first + i)
		in.CreatedAt = time.UnixMilli(1_700_000_000_000).Add(time.Duration(first+i) * time.Second).UTC()
		require.NoError(t, storage.Save(t.Context(), in))
	}
}

func subjects(items entities.PublishHistories) []string {
	out := make([]string, len(items))
	for i, h := range items {
		out[i] = h.Subject
	}
	return out
}

func TestSave_KeepsEveryField(t *testing.T) {
	t.Parallel()
	full := entities.PublishHistoryNew(func(h *entities.PublishHistory) {
		h.ConnectionID = new("deleted connection")
		h.ConnectionURL = "nats://a:4222"
		h.Stream = "ORDERS"
		h.Subject = "orders.1"
		h.SubjectPattern = new("orders.*")
		h.EncodingType = entities.EncodingTypeProtobuf
		h.MessageType = "acme.Order"
		h.PayloadJSON = `{"id": 1}`
		h.PayloadTruncated = true
		h.PayloadSize = 5000
		h.Sequence = new(uint64(math.MaxInt64))
		h.Success = true
		h.Duplicate = true
		h.Headers = map[string][]string{"Nats-Msg-Id": {"1"}}
		h.Error = new("none")
	})
	bare := entities.PublishHistoryNew(func(h *entities.PublishHistory) { h.Subject = "bare" })

	for _, in := range []*entities.PublishHistory{full, bare} {
		t.Run(in.Subject, func(t *testing.T) {
			t.Parallel()
			storage := sqlite.New(storagetest.Open(t))
			require.NoError(t, storage.Save(t.Context(), in))

			page, err := storage.List(t.Context(), &entities.PublishHistoryList{})
			require.NoError(t, err)
			assert.Equal(t, entities.PublishHistories{in}, page.Items)
		})
	}
}

func TestList_Filters(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	entry := func(id *string, url, stream string) func(*entities.PublishHistory) {
		return func(h *entities.PublishHistory) { h.ConnectionID, h.ConnectionURL, h.Stream = id, url, stream }
	}
	saveEntries(t, storage, 0,
		entry(new("a"), "nats://shared", "ORDERS"),
		entry(new("b"), "nats://shared", "ORDERS"),
		entry(new("b"), "nats://shared", "EVENTS"),
		entry(nil, "nats://other", "ORDERS"),
	)

	tests := []struct {
		name string
		in   entities.PublishHistoryList
		want []string
	}{
		{name: "none", want: []string{"3", "2", "1", "0"}},
		{name: "connection id", in: entities.PublishHistoryList{ConnectionID: new("b")}, want: []string{"2", "1"}},
		{name: "connection url", in: entities.PublishHistoryList{ConnectionURL: new("nats://shared")}, want: []string{"2", "1", "0"}},
		{name: "stream", in: entities.PublishHistoryList{Stream: new("ORDERS")}, want: []string{"3", "1", "0"}},
		{
			name: "all together",
			in:   entities.PublishHistoryList{ConnectionID: new("b"), ConnectionURL: new("nats://shared"), Stream: new("ORDERS")},
			want: []string{"1"},
		},
		{name: "no match", in: entities.PublishHistoryList{Stream: new("orders")}, want: []string{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tt.in.IncludeTotalCount = true
			page, err := storage.List(t.Context(), &tt.in)
			require.NoError(t, err)
			assert.Equal(t, tt.want, subjects(page.Items))
			assert.Equal(t, new(int64(len(tt.want))), page.Total)
		})
	}
}

func TestList_PagesKeepFilters(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	stream := func(name string) func(*entities.PublishHistory) {
		return func(h *entities.PublishHistory) { h.Stream = name }
	}
	saveEntries(t, storage, 0, stream("A"), stream("B"), stream("A"), stream("B"), stream("A"))

	in := &entities.PublishHistoryList{Limit: new(int64(2)), Stream: new("A")}
	page, err := storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, []string{"4", "2"}, subjects(page.Items))
	require.NotNil(t, page.NextCursor)

	in.Cursor = *page.NextCursor
	page, err = storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, []string{"0"}, subjects(page.Items))
	assert.Nil(t, page.NextCursor)
}

func TestPrune(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	const limit, slack = 3, 2
	none := func(*entities.PublishHistory) {}

	saveEntries(t, storage, 0, none, none, none, none, none)
	removed, err := storage.Prune(t.Context(), limit, slack)
	require.NoError(t, err)
	assert.Zero(t, removed, "five entries are within the slack")

	saveEntries(t, storage, 5, none)
	removed, err = storage.Prune(t.Context(), limit, slack)
	require.NoError(t, err)
	assert.Equal(t, int64(3), removed)

	page, err := storage.List(t.Context(), &entities.PublishHistoryList{})
	require.NoError(t, err)
	assert.Equal(t, []string{"5", "4", "3"}, subjects(page.Items))
}
