// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/proto/conflicts/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
)

func conflict(symbol string) *entities.SchemaConflict {
	return &entities.SchemaConflict{
		Kind:     entities.ConflictDifferentShape,
		Severity: entities.SeverityError,
		Symbol:   symbol,
		First:    entities.SchemaRef{SourceID: "shop", Revision: "v2", File: "order.proto"},
		Second:   entities.SchemaRef{SourceID: "warehouse", Revision: "v1", File: "old/order.proto"},
		Reason:   "shape differs",
	}
}

func TestReplaceAll(t *testing.T) {
	t.Parallel()
	db := storagetest.Open(t)
	storagetest.SaveSources(t, db, "shop", "warehouse")
	storage := sqlite.New(db)

	for _, want := range []entities.SchemaConflicts{
		{conflict("z.Order"), conflict("a.Order"), conflict("m.Order")},
		{conflict("b.Order")},
		nil,
	} {
		require.NoError(t, storage.ReplaceAll(t.Context(), want))
		got, err := storage.ListAll(t.Context())
		require.NoError(t, err)
		assert.Equal(t, want, got)
	}
}
