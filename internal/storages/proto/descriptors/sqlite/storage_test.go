// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/storages/proto/descriptors/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
)

// newStorage returns the schema storage of a database that has the sources "shop" and "warehouse".
func newStorage(t *testing.T) *sqlite.Storage {
	t.Helper()
	db := storagetest.Open(t)
	storagetest.SaveSources(t, db, "shop", "warehouse")
	return sqlite.New(db)
}

func schema(sourceID, revision, fingerprint string, compiledAt int64) *entities.ProtoDescriptor {
	return &entities.ProtoDescriptor{
		SourceID:        sourceID,
		Revision:        revision,
		DescriptorSet:   []byte{0x0a, 0x00, 0xff},
		Fingerprint:     fingerprint,
		MessageTypes:    []string{"shop.Order", "shop.Refund"},
		TargetFiles:     []string{"shop.proto"},
		CompiledAt:      compiledAt,
		CompileSettings: "proto\x00third_party\x01gen",
		FilesDigest:     "digest",
	}
}

func TestSave(t *testing.T) {
	t.Parallel()
	storage := newStorage(t)
	first := schema("shop", "local", "old", 1)
	require.NoError(t, storage.Save(t.Context(), first))
	got, err := storage.Get(t.Context(), "shop", "local")
	require.NoError(t, err)
	assert.Equal(t, first, got)

	second := schema("shop", "local", "new", 2)
	second.MessageTypes = nil
	require.NoError(t, storage.Save(t.Context(), second))
	got, err = storage.Get(t.Context(), "shop", "local")
	require.NoError(t, err)
	assert.Equal(t, second, got, "a revision has one schema")

	require.ErrorIs(t, storage.Save(t.Context(), schema("missing", "local", "new", 1)), errs.ErrProtoSourceNotFound)
}

func TestGetByFingerprint(t *testing.T) {
	t.Parallel()
	storage := newStorage(t)
	require.NoError(t, storage.Save(t.Context(), schema("shop", "v1", "same", 1)))
	require.NoError(t, storage.Save(t.Context(), schema("warehouse", "v9", "same", 1)))

	got, err := storage.GetByFingerprint(t.Context(), "warehouse", "same")
	require.NoError(t, err)
	assert.Equal(t, "v9", got.Revision)

	_, err = storage.GetByFingerprint(t.Context(), "shop", "other")
	require.ErrorIs(t, err, errs.ErrProtoDescriptorNotFound)
}

func TestListRevisions(t *testing.T) {
	t.Parallel()
	storage := newStorage(t)
	for _, s := range []*entities.ProtoDescriptor{
		schema("shop", "v1", "one", 10), schema("shop", "v3", "three", 30), schema("shop", "v2", "two", 20),
		schema("shop", "v0", "zero", 30), schema("warehouse", "v9", "nine", 90),
	} {
		require.NoError(t, storage.Save(t.Context(), s))
	}

	got, err := storage.ListRevisions(t.Context(), "shop")
	require.NoError(t, err)
	assert.Equal(t, []entities.SchemaRevision{
		{Revision: "v0", Fingerprint: "zero", CompiledAt: 30, MessageCount: 2},
		{Revision: "v3", Fingerprint: "three", CompiledAt: 30, MessageCount: 2},
		{Revision: "v2", Fingerprint: "two", CompiledAt: 20, MessageCount: 2},
		{Revision: "v1", Fingerprint: "one", CompiledAt: 10, MessageCount: 2},
	}, got)
}

func TestDelete(t *testing.T) {
	t.Parallel()
	storage := newStorage(t)
	require.NoError(t, storage.Save(t.Context(), schema("shop", "v1", "one", 1)))
	require.NoError(t, storage.Save(t.Context(), schema("shop", "v2", "two", 2)))

	require.NoError(t, storage.Delete(t.Context(), "shop", "v1"))
	require.NoError(t, storage.Delete(t.Context(), "shop", "v1"), "nothing is left to delete")

	_, err := storage.Get(t.Context(), "shop", "v1")
	require.ErrorIs(t, err, errs.ErrProtoDescriptorNotFound)
	_, err = storage.Get(t.Context(), "shop", "v2")
	require.NoError(t, err)
}
