// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
	"github.com/dmit-4884/natscope/internal/storages/templates/sqlite"
)

func template(name string) *entities.MessageTemplate {
	return entities.MessageTemplateNew(func(t *entities.MessageTemplate) {
		t.Name = name
		t.Subject = "orders.*"
		t.MessageType = "acme.Order"
		t.Data = `{"id": 1}`
		t.Headers = map[string][]string{"Trace": {"1"}}
		t.Wildcards = []string{"new"}
	})
}

func names(items entities.MessageTemplates) []string {
	out := make([]string, len(items))
	for i, t := range items {
		out[i] = t.Name
	}
	return out
}

func TestSave_KeepsEveryField(t *testing.T) {
	t.Parallel()
	bare := entities.MessageTemplateNew(func(t *entities.MessageTemplate) { t.Name = "bare" })

	for _, in := range []*entities.MessageTemplate{template("full"), bare} {
		t.Run(in.Name, func(t *testing.T) {
			t.Parallel()
			storage := sqlite.New(storagetest.Open(t))
			require.NoError(t, storage.Save(t.Context(), in))

			got, err := storage.Get(t.Context(), in.Id)
			require.NoError(t, err)
			assert.Equal(t, in, got)
		})
	}
}

func TestApply(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	kept, dropped := template("kept"), template("dropped")
	require.NoError(t, storage.Save(t.Context(), kept, dropped))

	kept.Subject = "changed"
	next := entities.MessageTemplates{kept, template("added")}
	require.NoError(t, storage.Apply(t.Context(), entities.Changes[*entities.MessageTemplate]{Save: next, Delete: []string{dropped.Id}}))
	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.ElementsMatch(t, next, all)
}

func TestUpdate(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	in := template("order")
	require.NoError(t, storage.Save(t.Context(), in))

	updated, err := storage.Update(t.Context(), in.Id, func(existing *entities.MessageTemplate) {
		existing.Name = "renamed"
		existing.Headers = nil
	})
	require.NoError(t, err)
	got, err := storage.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Equal(t, updated, got)
	assert.Equal(t, "renamed", got.Name)
	assert.Nil(t, got.Headers)

	_, err = storage.Update(t.Context(), "missing", func(*entities.MessageTemplate) { t.Error("mutate ran") })
	require.ErrorIs(t, err, errs.ErrMessageTemplateNotFound)
}

func TestUpdate_ConcurrentChangesAllStay(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	in := template("order")
	in.Wildcards = nil
	require.NoError(t, storage.Save(t.Context(), in))

	const writers = 20
	var group sync.WaitGroup
	for range writers {
		group.Go(func() {
			_, err := storage.Update(t.Context(), in.Id, func(existing *entities.MessageTemplate) {
				existing.Wildcards = append(existing.Wildcards, "more")
			})
			assert.NoError(t, err)
		})
	}
	group.Wait()

	got, err := storage.Get(t.Context(), in.Id)
	require.NoError(t, err)
	assert.Len(t, got.Wildcards, writers)
}

func TestLists_FollowTheLastUpdate(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	start := time.UnixMilli(1_700_000_000_000).UTC()
	for i, name := range []string{"a", "b", "c"} {
		in := template(name)
		in.CreatedAt = start.Add(-time.Duration(i) * time.Hour)
		in.UpdatedAt = start.Add(time.Duration(i) * time.Second)
		require.NoError(t, storage.Save(t.Context(), in))
	}

	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []string{"a", "b", "c"}, names(all))

	in := &entities.MessageTemplatesList{Limit: new(int64(2)), IncludeTotalCount: true}
	page, err := storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, []string{"c", "b"}, names(page.Items))
	assert.Equal(t, new(int64(3)), page.Total)
	require.NotNil(t, page.NextCursor)

	in.Cursor = *page.NextCursor
	page, err = storage.List(t.Context(), in)
	require.NoError(t, err)
	assert.Equal(t, []string{"a"}, names(page.Items))
	assert.Nil(t, page.NextCursor)
}

func TestDelete(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	first := template("first")
	require.NoError(t, storage.Save(t.Context(), first))
	require.NoError(t, storage.Save(t.Context(), template("second")))
	require.NoError(t, storage.Save(t.Context(), template("third")))

	require.NoError(t, storage.Delete(t.Context(), first.Id))
	_, err := storage.Get(t.Context(), first.Id)
	require.ErrorIs(t, err, errs.ErrMessageTemplateNotFound)
	require.ErrorIs(t, storage.Delete(t.Context(), first.Id), errs.ErrMessageTemplateNotFound)

	removed, err := storage.DeleteAll(t.Context())
	require.NoError(t, err)
	assert.Equal(t, int64(2), removed)
	all, err := storage.ListAll(t.Context())
	require.NoError(t, err)
	assert.Empty(t, all)
}
