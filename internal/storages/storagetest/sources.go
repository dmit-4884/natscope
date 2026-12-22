// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package storagetest

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"

	sourcessqlite "github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite"
)

// SaveSources stores a proto source under each id, for the rows that have to belong to one.
func SaveSources(tb testing.TB, db *sqlitedb.DB, ids ...string) {
	tb.Helper()
	storage := sourcessqlite.New(db, secrets.NewMemory())
	for _, id := range ids {
		require.NoError(tb, storage.Save(tb.Context(), entities.ProtoSourceNew(func(s *entities.ProtoSource) {
			s.Id = id
			s.Name = id
		})))
	}
}
