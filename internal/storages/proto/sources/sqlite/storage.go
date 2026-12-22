// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite/sqlcgen"
	"github.com/dmit-4884/natscope/internal/storages/vaulted"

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
	rows vaulted.Rows
}

// New returns the proto source storage of db, which keeps tokens in vault.
func New(db *sqlitedb.DB, vault secrets.Vault) *Storage {
	return &Storage{rows: vaulted.Rows{DB: db, Vault: vault, Namespace: vaultNamespace}}
}

func (s *Storage) Save(ctx context.Context, sources ...*entities.ProtoSource) error {
	return s.rows.Change(ctx, func(ctx context.Context) ([]vaulted.Entry, error) { return s.add(ctx, sources) })
}

func (s *Storage) ReplaceAll(ctx context.Context, sources entities.ProtoSources) ([]string, error) {
	var gone []string
	err := s.rows.Change(ctx, func(ctx context.Context) (_ []vaulted.Entry, err error) {
		if gone, err = s.queries(ctx).DeleteSources(ctx); err != nil {
			return nil, err
		}
		return s.add(ctx, sources)
	})
	if err != nil {
		return nil, err
	}
	s.rows.Forget(ctx, gone...)
	return gone, nil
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
	var updated *entities.ProtoSource
	err := s.rows.Change(ctx, func(ctx context.Context) ([]vaulted.Entry, error) {
		existing, err := s.Get(ctx, id)
		if err != nil {
			return nil, err
		}
		before := secretsOf(existing)
		mutate(existing)
		if err := s.put(ctx, existing); err != nil {
			return nil, err
		}
		updated = existing
		return []vaulted.Entry{{ID: id, Before: before, After: secretsOf(existing)}}, nil
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *Storage) Delete(ctx context.Context, id string) error {
	return s.rows.Change(ctx, func(ctx context.Context) ([]vaulted.Entry, error) {
		existing, err := s.Get(ctx, id)
		if err != nil {
			return nil, err
		}
		if err := dbErrors.RequireRow(s.queries(ctx).DeleteSource(ctx, id)); err != nil {
			return nil, err
		}
		return []vaulted.Entry{{ID: id, Before: secretsOf(existing)}}, nil
	})
}

func (s *Storage) add(ctx context.Context, sources []*entities.ProtoSource) ([]vaulted.Entry, error) {
	entries := make([]vaulted.Entry, len(sources))
	for i, source := range sources {
		if err := s.put(ctx, source); err != nil {
			return nil, err
		}
		entries[i] = vaulted.Entry{ID: source.Id, After: secretsOf(source)}
	}
	return entries, nil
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
	stored, err := s.rows.Vault.Get(ctx, vaultNamespace, row.ID)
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
	return sqlcgen.New(s.rows.DB.Queryer(ctx))
}
