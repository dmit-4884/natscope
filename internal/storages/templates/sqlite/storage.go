// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"

	"github.com/altessa-s/go-atlas-core/collections/slices"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/templates/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/templates"
)

var _ storage.Storage = (*Storage)(nil)

var dbErrors = sqlitedb.Errors{NotFound: errs.ErrMessageTemplateNotFound}

// Storage is the SQLite message template storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the message template storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Save(ctx context.Context, templates ...*entities.MessageTemplate) error {
	return s.db.WithTransaction(ctx, func(ctx context.Context) error {
		for _, template := range templates {
			if err := s.queries(ctx).PutTemplate(ctx, fromTemplate(template)); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Storage) Apply(ctx context.Context, changes entities.Changes[*entities.MessageTemplate]) error {
	return s.db.WithTransaction(ctx, func(ctx context.Context) error {
		for _, id := range changes.Delete {
			if _, err := s.queries(ctx).DeleteTemplate(ctx, id); err != nil {
				return err
			}
		}
		return s.Save(ctx, changes.Save...)
	})
}

func (s *Storage) Get(ctx context.Context, id string) (*entities.MessageTemplate, error) {
	row, err := s.queries(ctx).GetTemplate(ctx, id)
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return toTemplate(row), nil
}

func (s *Storage) Update(
	ctx context.Context,
	id string,
	mutate func(existing *entities.MessageTemplate),
) (*entities.MessageTemplate, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.MessageTemplate, error) {
		existing, err := s.Get(ctx, id)
		if err != nil {
			return nil, err
		}
		mutate(existing)
		return existing, s.Save(ctx, existing)
	})
}

func (s *Storage) List(
	ctx context.Context,
	in *entities.MessageTemplatesList,
) (*entities.List[entities.MessageTemplates], error) {
	queries := s.queries(ctx)
	page, err := sqlitedb.Listing[sqlcgen.TemplateRow]{
		Name: "templates",
		Rows: func(ctx context.Context, after sqlitedb.Position, limit int64) ([]sqlcgen.TemplateRow, error) {
			return queries.PageTemplates(ctx, sqlcgen.PageTemplatesParams{AfterKey: after.SortKey, AfterID: after.ID, PageSize: limit})
		},
		Count: queries.CountTemplates,
		Position: func(r sqlcgen.TemplateRow) sqlitedb.Position {
			return sqlitedb.Position{SortKey: r.UpdatedAt, ID: r.ID}
		},
	}.Page(ctx, &in.ListBase)
	if err != nil {
		return nil, err
	}
	return &entities.List[entities.MessageTemplates]{
		Items:      slices.To(page.Items, toTemplate),
		Total:      page.Total,
		NextCursor: page.NextCursor,
	}, nil
}

func (s *Storage) ListAll(ctx context.Context) (entities.MessageTemplates, error) {
	rows, err := s.queries(ctx).ListTemplates(ctx)
	return slices.To(rows, toTemplate), err
}

func (s *Storage) Delete(ctx context.Context, id string) error {
	return dbErrors.RequireRow(s.queries(ctx).DeleteTemplate(ctx, id))
}

func (s *Storage) DeleteAll(ctx context.Context) (int64, error) {
	return s.queries(ctx).DeleteTemplates(ctx)
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
