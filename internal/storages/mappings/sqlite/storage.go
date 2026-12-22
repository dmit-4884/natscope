// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"

	"github.com/altessa-s/go-atlas-core/collections/slices"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/mappings/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/mappings"
)

var _ storage.Storage = (*Storage)(nil)

var dbErrors = sqlitedb.Errors{
	NotFound:  errs.ErrMappingNotFound,
	Duplicate: errs.ErrMappingPatternAlreadyInUse,
}

// Storage is the SQLite subject mapping storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the subject mapping storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Save(ctx context.Context, in *entities.SubjectMapping) error {
	return dbErrors.Translate(s.queries(ctx).PutMapping(ctx, sqlcgen.PutMappingParams(fromMapping(in))))
}

func (s *Storage) Get(ctx context.Context, id string) (*entities.SubjectMapping, error) {
	row, err := s.queries(ctx).GetMapping(ctx, id)
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return toMapping(row), nil
}

func (s *Storage) List(
	ctx context.Context,
	in *entities.SubjectMappingsList,
) (*entities.List[entities.SubjectMappings], error) {
	queries := s.queries(ctx)
	page, err := sqlitedb.Listing[sqlcgen.MappingRow]{
		Name: "mappings",
		Rows: func(ctx context.Context, after sqlitedb.Position, limit int64) ([]sqlcgen.MappingRow, error) {
			return queries.PageMappings(ctx, sqlcgen.PageMappingsParams{AfterKey: after.SortKey, AfterID: after.ID, PageSize: limit})
		},
		Count:    queries.CountMappings,
		Position: func(r sqlcgen.MappingRow) sqlitedb.Position { return sqlitedb.Position{SortKey: r.CreatedAt, ID: r.ID} },
	}.Page(ctx, &in.ListBase)
	if err != nil {
		return nil, err
	}
	return &entities.List[entities.SubjectMappings]{
		Items:      slices.To(page.Items, toMapping),
		Total:      page.Total,
		NextCursor: page.NextCursor,
	}, nil
}

func (s *Storage) ListAll(ctx context.Context) (entities.SubjectMappings, error) {
	rows, err := s.queries(ctx).ListMappings(ctx)
	return slices.To(rows, toMapping), err
}

func (s *Storage) Update(
	ctx context.Context,
	id string,
	mutate func(existing *entities.SubjectMapping) error,
) (*entities.SubjectMapping, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.SubjectMapping, error) {
		existing, err := s.Get(ctx, id)
		if err != nil {
			return nil, err
		}
		if err := mutate(existing); err != nil {
			return nil, err
		}
		return existing, s.Save(ctx, existing)
	})
}

func (s *Storage) Delete(ctx context.Context, id string) error {
	return dbErrors.RequireRow(s.queries(ctx).DeleteMapping(ctx, id))
}

func (s *Storage) Merge(ctx context.Context, mappings entities.SubjectMappings) (*entities.SubjectMappingMergeResult, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.SubjectMappingMergeResult, error) {
		stored, err := s.queries(ctx).ListMappings(ctx)
		if err != nil {
			return nil, err
		}
		rows, result, err := mergeRows(stored, mappings)
		if err != nil {
			return nil, err
		}
		return result, s.put(ctx, rows...)
	})
}

func (s *Storage) ReplaceAll(ctx context.Context, mappings entities.SubjectMappings) (int64, error) {
	if err := checkTargets(mappings); err != nil {
		return 0, err
	}
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (int64, error) {
		removed, err := s.queries(ctx).DeleteMappings(ctx)
		if err != nil {
			return 0, err
		}
		return removed, s.put(ctx, slices.To(mappings, fromMapping)...)
	})
}

func (s *Storage) put(ctx context.Context, rows ...sqlcgen.MappingRow) error {
	for _, row := range rows {
		if err := s.queries(ctx).PutMapping(ctx, sqlcgen.PutMappingParams(row)); err != nil {
			return dbErrors.Translate(err)
		}
	}
	return nil
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
