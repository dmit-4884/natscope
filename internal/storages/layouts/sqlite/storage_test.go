// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/storages/layouts/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"

	connectionssqlite "github.com/dmit-4884/natscope/internal/storages/connections/sqlite"
)

// newStorage returns the layout storage and the storage of the connections the layouts belong to.
func newStorage(t *testing.T) (*sqlite.Storage, *connectionssqlite.Storage) {
	t.Helper()
	db := storagetest.Open(t)
	return sqlite.New(db), connectionssqlite.New(db, secrets.NewMemory())
}

func saveConnection(t *testing.T, connections *connectionssqlite.Storage, name string) string {
	t.Helper()
	in := entities.SavedConnectionNew(func(c *entities.SavedConnection) { c.Name = name })
	require.NoError(t, connections.Save(t.Context(), in))
	return in.Id
}

func TestUpdate(t *testing.T) {
	t.Parallel()
	storage, connections := newStorage(t)
	id := saveConnection(t, connections, "prod")
	at := time.UnixMilli(1_700_000_000_123).UTC()

	created, err := storage.Update(t.Context(), id, func(l *entities.SidebarLayout) {
		assert.Equal(t, &entities.SidebarLayout{ConnectionID: id}, l)
		l.Streams = entities.SectionLayout{Pinned: []string{"ORDERS", "AUDIT"}, Order: []string{"EVENTS"}}
		l.KV = entities.SectionLayout{Pinned: []string{"config"}, Order: []string{"flags", "cache"}}
		l.Objects = entities.SectionLayout{Pinned: []string{"assets"}, Order: []string{"logs"}}
		l.UpdatedAt = at
	})
	require.NoError(t, err)
	got, err := storage.Get(t.Context(), id)
	require.NoError(t, err)
	assert.Equal(t, created, got)

	_, err = storage.Update(t.Context(), id, func(l *entities.SidebarLayout) { l.KV = entities.SectionLayout{} })
	require.NoError(t, err)
	got, err = storage.Get(t.Context(), id)
	require.NoError(t, err)
	created.KV = entities.SectionLayout{}
	assert.Equal(t, created, got)
}

func TestUpdate_UnknownConnection(t *testing.T) {
	t.Parallel()
	storage, _ := newStorage(t)

	_, err := storage.Update(t.Context(), "missing", func(*entities.SidebarLayout) {})
	require.ErrorIs(t, err, errs.ErrSavedConnectionNotFound)
}

func TestGet_LayoutBelongsToConnection(t *testing.T) {
	t.Parallel()
	storage, connections := newStorage(t)
	first, second := saveConnection(t, connections, "first"), saveConnection(t, connections, "second")
	_, err := storage.Update(t.Context(), first, func(l *entities.SidebarLayout) { l.Streams.Pinned = []string{"ORDERS"} })
	require.NoError(t, err)

	_, err = storage.Get(t.Context(), second)
	require.ErrorIs(t, err, errs.ErrSidebarLayoutNotFound)

	_, err = connections.Update(t.Context(), first, func(c *entities.SavedConnection) error { c.Name = "renamed"; return nil })
	require.NoError(t, err)
	_, err = storage.Get(t.Context(), first)
	require.NoError(t, err, "an edit of the connection keeps its layout")

	require.NoError(t, connections.Delete(t.Context(), first))
	_, err = storage.Get(t.Context(), first)
	require.ErrorIs(t, err, errs.ErrSidebarLayoutNotFound)
}
