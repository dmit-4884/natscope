// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/storages/mappings/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
)

// mapping maps a pattern of the source "shop", which no table knows.
func mapping(pattern, messageType string) *entities.SubjectMapping {
	return entities.SubjectMappingNew(func(m *entities.SubjectMapping) {
		m.Pattern = pattern
		m.MessageType = messageType
		m.SourceID = "shop"
	})
}

func save(t *testing.T, storage *sqlite.Storage, mappings ...*entities.SubjectMapping) {
	t.Helper()
	for i, m := range mappings {
		m.CreatedAt = time.UnixMilli(1_700_000_000_000).Add(time.Duration(i) * time.Second).UTC()
		require.NoError(t, storage.Save(t.Context(), m))
	}
}

func TestSave_KeepsEveryField(t *testing.T) {
	t.Parallel()
	full := mapping("orders.>", "acme.Order")
	full.PinnedFingerprint = new("fingerprint")
	full.Framing = entities.Framing{Kind: entities.FramingCustom, SchemaID: 7, Prefix: []byte{0xca, 0x00}, Suffix: []byte{0x0a}}

	for _, in := range []*entities.SubjectMapping{full, mapping("bare", "acme.Order")} {
		t.Run(in.Pattern, func(t *testing.T) {
			t.Parallel()
			storage := sqlite.New(storagetest.Open(t))
			require.NoError(t, storage.Save(t.Context(), in))

			got, err := storage.Get(t.Context(), in.Id)
			require.NoError(t, err)
			assert.Equal(t, in, got)
		})
	}
}

func TestSave_PatternIsUniquePerSource(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	save(t, storage, mapping("orders.>", "acme.Order"))

	require.ErrorIs(t, storage.Save(t.Context(), mapping("orders.>", "acme.Refund")), errs.ErrMappingPatternAlreadyInUse)

	other := mapping("orders.>", "acme.Order")
	other.SourceID = "warehouse"
	require.NoError(t, storage.Save(t.Context(), other))
}

func TestUpdate(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	first, second := mapping("a", "A"), mapping("b", "B")
	save(t, storage, first, second)

	updated, err := storage.Update(t.Context(), first.Id, func(m *entities.SubjectMapping) error {
		m.Pattern = "c"
		return nil
	})
	require.NoError(t, err)
	got, err := storage.Get(t.Context(), first.Id)
	require.NoError(t, err)
	assert.Equal(t, updated, got)
	assert.Equal(t, "c", got.Pattern)

	errRefused := errors.New("refused")
	tests := []struct {
		name   string
		id     string
		mutate func(m *entities.SubjectMapping) error
		want   error
	}{
		{name: "missing", id: "missing", want: errs.ErrMappingNotFound},
		{
			name: "mutate fails", id: second.Id, want: errRefused,
			mutate: func(m *entities.SubjectMapping) error { m.Pattern = "d"; return errRefused },
		},
		{
			name: "pattern is taken", id: second.Id, want: errs.ErrMappingPatternAlreadyInUse,
			mutate: func(m *entities.SubjectMapping) error { m.Pattern = "c"; return nil },
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := storage.Update(t.Context(), tt.id, tt.mutate)
			require.ErrorIs(t, err, tt.want)
			got, err := storage.Get(t.Context(), second.Id)
			require.NoError(t, err)
			assert.Equal(t, second, got)
		})
	}
}

func TestDelete(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	in := mapping("a", "A")
	save(t, storage, in)

	require.NoError(t, storage.Delete(t.Context(), in.Id))
	_, err := storage.Get(t.Context(), in.Id)
	require.ErrorIs(t, err, errs.ErrMappingNotFound)
	require.ErrorIs(t, storage.Delete(t.Context(), in.Id), errs.ErrMappingNotFound)
}

func TestLists(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	a, b, c := mapping("a", "A"), mapping("b", "B"), mapping("c", "C")
	save(t, storage, a, b, c)

	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, entities.SubjectMappings{a, b, c}, all)

	in := &entities.SubjectMappingsList{Limit: new(int64(2)), IncludeTotalCount: true}
	page, err := storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, entities.SubjectMappings{c, b}, page.Items)
	assert.Equal(t, new(int64(3)), page.Total)
	require.NotNil(t, page.NextCursor)

	in.Cursor = *page.NextCursor
	page, err = storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, entities.SubjectMappings{a}, page.Items)
	assert.Nil(t, page.NextCursor)
}

func TestMerge(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	kept, other := mapping("kept", "Kept"), mapping("other", "Other")
	kept.PinnedFingerprint = new("old pin")
	save(t, storage, kept, other)

	result, err := storage.Merge(t.Context(), entities.SubjectMappings{mapping("kept", "New"), mapping("added", "Added")})
	require.NoError(t, err)
	assert.Equal(t, &entities.SubjectMappingMergeResult{Created: 1, Updated: 1}, result)
	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	types := map[string]string{}
	for _, m := range all {
		types[m.Pattern] = m.MessageType
	}
	assert.Equal(t, map[string]string{"kept": "New", "other": "Other", "added": "Added"}, types)
	got, err := storage.Get(t.Context(), kept.Id)
	require.NoError(t, err)
	assert.Equal(t, kept.CreatedAt, got.CreatedAt)
	assert.Equal(t, new("old pin"), got.PinnedFingerprint)

	pinned := mapping("kept", "New")
	pinned.PinnedFingerprint = new("new pin")
	_, err = storage.Merge(t.Context(), entities.SubjectMappings{pinned})
	require.NoError(t, err)
	got, err = storage.Get(t.Context(), kept.Id)
	require.NoError(t, err)
	assert.Equal(t, new("new pin"), got.PinnedFingerprint, "a pin of its own wins")
}

func TestReplaceAll(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	stored := mapping("kept", "Kept")
	stored.PinnedFingerprint = new("pin")
	save(t, storage, stored, mapping("dropped", "Dropped"))

	next := entities.SubjectMappings{mapping("b", "B"), mapping("kept", "Kept"), mapping("a", "A")}
	removed, err := storage.ReplaceAll(t.Context(), next)
	require.NoError(t, err)
	assert.Equal(t, int64(2), removed)
	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, next, all, "nothing of the stored ones, in the order of the set")

	removed, err = storage.ReplaceAll(t.Context(), nil)
	require.NoError(t, err)
	assert.Equal(t, int64(3), removed)
}

func TestSets_RefuseARepeatedPattern(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	stored := mapping("stored", "Stored")
	save(t, storage, stored)
	twice := entities.SubjectMappings{mapping("a", "A"), mapping("a", "B")}

	_, err := storage.Merge(t.Context(), twice)
	require.ErrorIs(t, err, errs.ErrMappingDuplicateInBatch)
	_, err = storage.ReplaceAll(t.Context(), twice)
	require.ErrorIs(t, err, errs.ErrMappingDuplicateInBatch)

	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, entities.SubjectMappings{stored}, all)
}
