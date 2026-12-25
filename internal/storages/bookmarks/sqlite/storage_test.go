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
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/bookmarks/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"

	connectionssqlite "github.com/dmit-4884/natscope/internal/storages/connections/sqlite"
)

var born = time.UnixMilli(1_700_000_000_000).UTC()

func openStorage(t *testing.T) (*sqlite.Storage, *sqlitedb.DB, string) {
	t.Helper()
	db := storagetest.Open(t)
	connection := entities.SavedConnectionNew(func(c *entities.SavedConnection) {
		c.Name = "local"
		c.URLs = []string{"nats://a:4222"}
	})
	require.NoError(t, connectionssqlite.New(db, storagetest.NewVault()).Save(t.Context(), connection))
	return sqlite.New(db), db, connection.Id
}

func bookmark(connectionID string, created time.Time, sequence uint64) *entities.Bookmark {
	return &entities.Bookmark{
		BaseEntity: *entities.New(), ConnectionID: connectionID, StreamName: "ORDERS", StreamCreatedAt: created,
		Sequence: sequence, Subject: "orders.new", MessageTime: born.Add(time.Minute), Note: "look",
	}
}

func TestAdd_KeepsEveryFieldAndOneBookmarkPerMessage(t *testing.T) {
	t.Parallel()
	storage, _, connectionID := openStorage(t)
	first := bookmark(connectionID, born, 7)
	got, err := storage.Add(t.Context(), first)
	require.NoError(t, err)
	assert.Equal(t, first, got)

	again, err := storage.Add(t.Context(), bookmark(connectionID, born, 7))
	require.NoError(t, err)
	assert.Equal(t, first, again, "the message keeps the bookmark it has")

	anew, err := storage.Add(t.Context(), bookmark(connectionID, born.Add(time.Hour), 7))
	require.NoError(t, err)
	assert.NotEqual(t, first.Id, anew.Id, "a stream made anew has other messages")

	list, err := storage.List(t.Context(), connectionID)
	require.NoError(t, err)
	assert.Equal(t, []*entities.Bookmark{anew, first}, list)
}

func TestUpdateAndDelete(t *testing.T) {
	t.Parallel()
	storage, _, connectionID := openStorage(t)
	added, err := storage.Add(t.Context(), bookmark(connectionID, born, 7))
	require.NoError(t, err)

	later := added.UpdatedAt.Add(time.Hour)
	changed, err := storage.Update(t.Context(), added.Id, func(b *entities.Bookmark) { b.Note, b.UpdatedAt = "checked", later })
	require.NoError(t, err)
	assert.Equal(t, "checked", changed.Note)
	assert.Equal(t, later, changed.UpdatedAt)
	list, err := storage.List(t.Context(), connectionID)
	require.NoError(t, err)
	assert.Equal(t, []*entities.Bookmark{changed}, list)

	require.NoError(t, storage.Delete(t.Context(), added.Id))
	require.ErrorIs(t, storage.Delete(t.Context(), added.Id), errs.ErrBookmarkNotFound)
	_, err = storage.Update(t.Context(), added.Id, func(*entities.Bookmark) {})
	require.ErrorIs(t, err, errs.ErrBookmarkNotFound)
}

func TestBookmarks_GoWithTheirConnection(t *testing.T) {
	t.Parallel()
	storage, db, connectionID := openStorage(t)
	_, err := storage.Add(t.Context(), bookmark(connectionID, born, 7))
	require.NoError(t, err)

	require.NoError(t, connectionssqlite.New(db, storagetest.NewVault()).Delete(t.Context(), connectionID))
	list, err := storage.List(t.Context(), connectionID)
	require.NoError(t, err)
	assert.Empty(t, list)
	_, err = storage.Add(t.Context(), bookmark(connectionID, born, 7))
	require.ErrorIs(t, err, errs.ErrSavedConnectionNotFound)
}
