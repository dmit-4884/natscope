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
	"github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/proto/sources"
)

var _ storage.Storage = (*Storage)(nil)

// vaultNamespace holds the secrets of proto sources in the vault.
const vaultNamespace = "proto_sources"

var dbErrors = sqlitedb.Errors{
	NotFound:  errs.ErrProtoSourceNotFound,
	Duplicate: errs.ErrProtoSourceNameAlreadyInUse,
}

// Storage is the SQLite proto source storage.
type Storage struct {
	db    *sqlitedb.DB
	vault secrets.Vault
}

// New returns the proto source storage of db, which keeps tokens in vault.
func New(db *sqlitedb.DB, vault secrets.Vault) *Storage {
	return &Storage{db: db, vault: vault}
}

func (s *Storage) Save(ctx context.Context, in *entities.ProtoSource) error {
	return s.db.WithTransaction(ctx, func(ctx context.Context) error {
		if err := s.put(ctx, in); err != nil {
			return err
		}
		return s.vault.Put(ctx, vaultNamespace, in.Id, secretsOf(in))
	})
}

func (s *Storage) Get(ctx context.Context, id string) (*entities.ProtoSource, error) {
	row, err := s.queries(ctx).GetSource(ctx, id)
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return s.load(ctx, row)
}

func (s *Storage) List(
	ctx context.Context,
	in *entities.ProtoSourcesList,
) (*entities.List[entities.ProtoSources], error) {
	queries := s.queries(ctx)
	page, err := sqlitedb.Listing[sqlcgen.SourceRow]{
		Name: "proto_sources",
		Rows: func(ctx context.Context, after sqlitedb.Position, limit int64) ([]sqlcgen.SourceRow, error) {
			return queries.PageSources(ctx, sqlcgen.PageSourcesParams{AfterKey: after.SortKey, AfterID: after.ID, PageSize: limit})
		},
		Count:    queries.CountSources,
		Position: func(r sqlcgen.SourceRow) sqlitedb.Position { return sqlitedb.Position{SortKey: r.CreatedAt, ID: r.ID} },
	}.Page(ctx, &in.ListBase)
	if err != nil {
		return nil, err
	}
	items, err := s.loadAll(ctx, page.Items)
	if err != nil {
		return nil, err
	}
	return &entities.List[entities.ProtoSources]{Items: items, Total: page.Total, NextCursor: page.NextCursor}, nil
}

func (s *Storage) ListAll(ctx context.Context) (entities.ProtoSources, error) {
	rows, err := s.queries(ctx).ListSources(ctx)
	if err != nil {
		return nil, err
	}
	return s.loadAll(ctx, rows)
}

func (s *Storage) Update(
	ctx context.Context,
	id string,
	mutate func(existing *entities.ProtoSource),
) (*entities.ProtoSource, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.ProtoSource, error) {
		existing, err := s.Get(ctx, id)
		if err != nil {
			return nil, err
		}
		before := secretsOf(existing)
		mutate(existing)
		if err := s.put(ctx, existing); err != nil {
			return nil, err
		}
		// A keychain is slow and may ask the user for permission, so it hears only about changes.
		after := secretsOf(existing)
		if maps.Equal(before, after) {
			return existing, nil
		}
		return existing, s.vault.Put(ctx, vaultNamespace, id, after)
	})
}

func (s *Storage) Delete(ctx context.Context, id string) error {
	return s.db.WithTransaction(ctx, func(ctx context.Context) error {
		if err := dbErrors.RequireRow(s.queries(ctx).DeleteSource(ctx, id)); err != nil {
			return err
		}
		return s.vault.Delete(ctx, vaultNamespace, id)
	})
}

func (s *Storage) put(ctx context.Context, source *entities.ProtoSource) error {
	params, err := fromSource(source)
	if err != nil {
		return err
	}
	return dbErrors.Translate(s.queries(ctx).PutSource(ctx, params))
}

// load completes a row with its secrets.
func (s *Storage) load(ctx context.Context, row sqlcgen.SourceRow) (*entities.ProtoSource, error) {
	stored, err := s.vault.Get(ctx, vaultNamespace, row.ID)
	if err != nil {
		return nil, err
	}
	return toSource(row, stored)
}

func (s *Storage) loadAll(ctx context.Context, rows []sqlcgen.SourceRow) (entities.ProtoSources, error) {
	out := make(entities.ProtoSources, len(rows))
	for i, row := range rows {
		source, err := s.load(ctx, row)
		if err != nil {
			return nil, err
		}
		out[i] = source
	}
	return out, nil
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
