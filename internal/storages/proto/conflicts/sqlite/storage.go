// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"

	"github.com/altessa-s/go-atlas-core/collections/slices"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/proto/conflicts/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/proto/conflicts"
)

var _ storage.Storage = (*Storage)(nil)

// Storage is the SQLite schema conflict storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the schema conflict storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) ReplaceAll(ctx context.Context, conflicts entities.SchemaConflicts) error {
	return s.db.WithTransaction(ctx, func(ctx context.Context) error {
		queries := s.queries(ctx)
		if err := queries.DeleteConflicts(ctx); err != nil {
			return err
		}
		for i, conflict := range conflicts {
			if err := queries.InsertConflict(ctx, fromConflict(i, conflict)); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Storage) ListAll(ctx context.Context) (entities.SchemaConflicts, error) {
	rows, err := s.queries(ctx).ListConflicts(ctx)
	return slices.To(rows, toConflict), err
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
