// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"
	"errors"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/settings/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/settings"
)

var _ storage.Storage = (*Storage)(nil)

var dbErrors = sqlitedb.Errors{NotFound: errs.ErrSettingsNotFound}

// Storage is the SQLite user settings storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the user settings storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Get(ctx context.Context) (*entities.UserSettings, error) {
	row, err := s.queries(ctx).GetSettings(ctx)
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return toSettings(row), nil
}

func (s *Storage) Update(ctx context.Context, mutate func(existing *entities.UserSettings)) (*entities.UserSettings, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.UserSettings, error) {
		existing, err := s.Get(ctx)
		if errors.Is(err, errs.ErrSettingsNotFound) {
			existing, err = entities.UserSettingsNew(), nil
		}
		if err != nil {
			return nil, err
		}
		mutate(existing)
		return existing, s.queries(ctx).PutSettings(ctx, fromSettings(existing))
	})
}

func (s *Storage) Delete(ctx context.Context) error {
	return dbErrors.RequireRow(s.queries(ctx).DeleteSettings(ctx))
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
