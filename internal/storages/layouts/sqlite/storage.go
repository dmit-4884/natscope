// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"
	"errors"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/layouts/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/layouts"
)

var _ storage.Storage = (*Storage)(nil)

var dbErrors = sqlitedb.Errors{
	NotFound:      errs.ErrSidebarLayoutNotFound,
	MissingParent: errs.ErrSavedConnectionNotFound,
}

// Storage is the SQLite sidebar layout storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the sidebar layout storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Get(ctx context.Context, connectionID string) (*entities.SidebarLayout, error) {
	row, err := s.queries(ctx).GetLayout(ctx, connectionID)
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return toLayout(row), nil
}

func (s *Storage) Update(
	ctx context.Context,
	connectionID string,
	mutate func(existing *entities.SidebarLayout),
) (*entities.SidebarLayout, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.SidebarLayout, error) {
		existing, err := s.Get(ctx, connectionID)
		if errors.Is(err, errs.ErrSidebarLayoutNotFound) {
			existing, err = &entities.SidebarLayout{ConnectionID: connectionID}, nil
		}
		if err != nil {
			return nil, err
		}
		mutate(existing)
		return existing, dbErrors.Translate(s.queries(ctx).PutLayout(ctx, fromLayout(existing)))
	})
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
