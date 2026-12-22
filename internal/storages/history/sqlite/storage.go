// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"

	"github.com/altessa-s/go-atlas-core/collections/slices"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/history/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/history"
)

var _ storage.Storage = (*Storage)(nil)

// Storage is the SQLite publish history storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the publish history storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Save(ctx context.Context, in *entities.PublishHistory) error {
	return s.queries(ctx).InsertEntry(ctx, fromEntry(in))
}

func (s *Storage) List(
	ctx context.Context,
	in *entities.PublishHistoryList,
) (*entities.List[entities.PublishHistories], error) {
	queries := s.queries(ctx)
	page, err := sqlitedb.Listing[sqlcgen.EntryRow]{
		Name: "history",
		Rows: func(ctx context.Context, after sqlitedb.Position, limit int64) ([]sqlcgen.EntryRow, error) {
			return queries.PageEntries(ctx, sqlcgen.PageEntriesParams{
				AfterKey:      after.SortKey,
				AfterID:       after.ID,
				ConnectionID:  in.ConnectionID,
				ConnectionUrl: in.ConnectionURL,
				Stream:        in.Stream,
				PageSize:      limit,
			})
		},
		Count: func(ctx context.Context) (int64, error) {
			return queries.CountEntries(ctx, sqlcgen.CountEntriesParams{
				ConnectionID:  in.ConnectionID,
				ConnectionUrl: in.ConnectionURL,
				Stream:        in.Stream,
			})
		},
		Position: func(r sqlcgen.EntryRow) sqlitedb.Position { return sqlitedb.Position{SortKey: r.CreatedAt, ID: r.ID} },
	}.Page(ctx, &in.ListBase)
	if err != nil {
		return nil, err
	}
	return &entities.List[entities.PublishHistories]{
		Items:      slices.To(page.Items, toEntry),
		Total:      page.Total,
		NextCursor: page.NextCursor,
	}, nil
}

func (s *Storage) Prune(ctx context.Context, limit, slack int) (int64, error) {
	return s.queries(ctx).DeleteOldEntries(ctx, sqlcgen.DeleteOldEntriesParams{
		Keep:      int64(limit),
		Threshold: int64(limit + slack),
	})
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
