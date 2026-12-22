// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"
	"maps"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/connections/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/connections"
)

var _ storage.Storage = (*Storage)(nil)

// vaultNamespace holds the secrets of connections in the vault.
const vaultNamespace = "connections"

var dbErrors = sqlitedb.Errors{
	NotFound:  errs.ErrSavedConnectionNotFound,
	Duplicate: errs.ErrConnectionNameAlreadyInUse,
}

// Storage is the SQLite connection storage.
type Storage struct {
	db    *sqlitedb.DB
	vault secrets.Vault
}

// New returns the connection storage of db, which keeps secrets in vault.
func New(db *sqlitedb.DB, vault secrets.Vault) *Storage {
	return &Storage{db: db, vault: vault}
}

func (s *Storage) Save(ctx context.Context, in *entities.SavedConnection) error {
	return s.db.WithTransaction(ctx, func(ctx context.Context) error {
		if err := s.queries(ctx).PutConnection(ctx, fromConnection(in)); err != nil {
			return dbErrors.Translate(err)
		}
		return s.vault.Put(ctx, vaultNamespace, in.Id, secretsOf(in))
	})
}

func (s *Storage) Get(ctx context.Context, id string) (*entities.SavedConnection, error) {
	row, err := s.queries(ctx).GetConnection(ctx, id)
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return s.load(ctx, row)
}

func (s *Storage) Exists(ctx context.Context, id string) (bool, error) {
	return s.queries(ctx).ConnectionExists(ctx, id)
}

func (s *Storage) List(
	ctx context.Context,
	in *entities.SavedConnectionsList,
) (*entities.List[entities.SavedConnections], error) {
	queries := s.queries(ctx)
	page, err := sqlitedb.Listing[sqlcgen.ConnectionRow]{
		Name: "connections",
		Rows: func(ctx context.Context, after sqlitedb.Position, limit int64) ([]sqlcgen.ConnectionRow, error) {
			return queries.PageConnections(ctx, sqlcgen.PageConnectionsParams{AfterKey: after.SortKey, AfterID: after.ID, PageSize: limit})
		},
		Count: queries.CountConnections,
		Position: func(r sqlcgen.ConnectionRow) sqlitedb.Position {
			return sqlitedb.Position{SortKey: r.CreatedAt, ID: r.ID}
		},
	}.Page(ctx, &in.ListBase)
	if err != nil {
		return nil, err
	}
	items, err := s.loadAll(ctx, page.Items)
	if err != nil {
		return nil, err
	}
	return &entities.List[entities.SavedConnections]{Items: items, Total: page.Total, NextCursor: page.NextCursor}, nil
}

func (s *Storage) ListAll(ctx context.Context) (entities.SavedConnections, error) {
	rows, err := s.queries(ctx).ListConnections(ctx)
	if err != nil {
		return nil, err
	}
	return s.loadAll(ctx, rows)
}

func (s *Storage) ListNames(ctx context.Context) ([]string, error) {
	return s.queries(ctx).ListConnectionNames(ctx)
}

func (s *Storage) Update(
	ctx context.Context,
	id string,
	mutate func(existing *entities.SavedConnection),
) (*entities.SavedConnection, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.SavedConnection, error) {
		existing, err := s.Get(ctx, id)
		if err != nil {
			return nil, err
		}
		before := secretsOf(existing)
		mutate(existing)
		if err := s.queries(ctx).PutConnection(ctx, fromConnection(existing)); err != nil {
			return nil, dbErrors.Translate(err)
		}
		// A keychain is slow and may ask the user for permission, so it hears only about changes.
		after := secretsOf(existing)
		if maps.Equal(before, after) {
			return existing, nil
		}
		return existing, s.vault.Put(ctx, vaultNamespace, id, after)
	})
}

func (s *Storage) SaveProbe(ctx context.Context, id string, probe *entities.ConnectionMeta) error {
	return dbErrors.RequireRow(s.queries(ctx).PutProbe(ctx, fromProbe(id, probe)))
}

func (s *Storage) Delete(ctx context.Context, id string) error {
	return s.db.WithTransaction(ctx, func(ctx context.Context) error {
		if err := dbErrors.RequireRow(s.queries(ctx).DeleteConnection(ctx, id)); err != nil {
			return err
		}
		return s.vault.Delete(ctx, vaultNamespace, id)
	})
}

// load completes a row with its secrets.
func (s *Storage) load(ctx context.Context, row sqlcgen.ConnectionRow) (*entities.SavedConnection, error) {
	stored, err := s.vault.Get(ctx, vaultNamespace, row.ID)
	if err != nil {
		return nil, err
	}
	return toConnection(row, stored), nil
}

func (s *Storage) loadAll(ctx context.Context, rows []sqlcgen.ConnectionRow) (entities.SavedConnections, error) {
	out := make(entities.SavedConnections, len(rows))
	for i, row := range rows {
		connection, err := s.load(ctx, row)
		if err != nil {
			return nil, err
		}
		out[i] = connection
	}
	return out, nil
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
