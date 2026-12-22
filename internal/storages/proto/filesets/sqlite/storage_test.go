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
	"github.com/dmit-4884/natscope/internal/storages/proto/filesets/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
)

// newStorage returns the file storage of a database that has the sources "shop" and "warehouse".
func newStorage(t *testing.T) *sqlite.Storage {
	t.Helper()
	db := storagetest.Open(t)
	storagetest.SaveSources(t, db, "shop", "warehouse")
	return sqlite.New(db)
}

func fileSet(sourceID, revision string, files ...entities.ProtoFileEntry) *entities.ProtoFileSet {
	return &entities.ProtoFileSet{
		SourceID:  sourceID,
		Revision:  revision,
		Files:     files,
		Configs:   []entities.ProtoFileEntry{{Path: "buf.yaml", Content: "version: v2"}},
		FetchedAt: time.UnixMilli(1_700_000_000_123).UTC(),
	}
}

func TestSave(t *testing.T) {
	t.Parallel()
	storage := newStorage(t)
	order := entities.ProtoFileEntry{Path: "shop/order.proto", Content: "message Order {}"}
	refund := entities.ProtoFileEntry{Path: "shop/refund.proto", Content: "message Refund {}"}

	require.NoError(t, storage.Save(t.Context(), fileSet("shop", "v1", refund, order)))
	got, err := storage.Get(t.Context(), "shop", "v1")
	require.NoError(t, err)
	assert.Equal(t, fileSet("shop", "v1", order, refund), got)

	require.NoError(t, storage.Save(t.Context(), fileSet("shop", "v1", refund)))
	got, err = storage.Get(t.Context(), "shop", "v1")
	require.NoError(t, err)
	assert.Equal(t, fileSet("shop", "v1", refund), got, "the new set replaces the files of the old one")

	require.ErrorIs(t, storage.Save(t.Context(), fileSet("missing", "v1", order)), errs.ErrProtoSourceNotFound)
}

func TestDelete(t *testing.T) {
	t.Parallel()
	storage := newStorage(t)
	file := entities.ProtoFileEntry{Path: "a.proto", Content: "a"}
	kept := []*entities.ProtoFileSet{fileSet("shop", "v2", file), fileSet("warehouse", "v1", file)}
	for _, set := range append(kept, fileSet("shop", "v1", file)) {
		require.NoError(t, storage.Save(t.Context(), set))
	}

	require.NoError(t, storage.Delete(t.Context(), "shop", "v1"))
	require.NoError(t, storage.Delete(t.Context(), "shop", "v1"), "nothing is left to delete")

	_, err := storage.Get(t.Context(), "shop", "v1")
	require.ErrorIs(t, err, errs.ErrProtoFileSetNotFound)
	for _, want := range kept {
		got, err := storage.Get(t.Context(), want.SourceID, want.Revision)
		require.NoError(t, err)
		assert.Equal(t, want, got)
	}
}
