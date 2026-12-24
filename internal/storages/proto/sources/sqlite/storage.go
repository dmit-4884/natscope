// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"
	"errors"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite/sqlcgen"
	"github.com/dmit-4884/natscope/internal/storages/vaulted"

	storage "github.com/dmit-4884/natscope/internal/storages/proto/sources"
)

var _ storage.Storage = (*Storage)(nil)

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
	return &Storage{rows: vaulted.Rows{DB: db, Vault: vault, Namespace: vaulted.ProtoSources}}
}

func (s *Storage) Save(ctx context.Context, sources ...*entities.ProtoSource) error {
	return s.rows.Change(ctx, func(ctx context.Context, change *vaulted.Change) error { return s.add(ctx, change, sources) })
}

func (s *Storage) Apply(ctx context.Context, changes entities.Changes[*entities.ProtoSource]) (entities.ProtoSources, error) {
	var before entities.ProtoSources
	err := s.rows.Change(ctx, func(ctx context.Context, change *vaulted.Change) error {
		// The removed ones go first, because a new one may take over the name.
		for _, id := range changes.Delete {
			stored, set, err := s.read(ctx, id)
			if errors.Is(err, dbErrors.NotFound) {
				continue
			}
			if err != nil {
				return err
			}
			if _, err := s.queries(ctx).DeleteSource(ctx, id); err != nil {
				return err
			}
			change.Replace(set.Key)
			before = append(before, stored)
		}
		for _, item := range changes.Save {
			stored, set, err := s.read(ctx, item.Id)
			if err != nil && !errors.Is(err, dbErrors.NotFound) {
				return err
			}
			if err == nil {
				before = append(before, stored)
			}
			if err := s.put(ctx, change, set, item); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return before, nil
}

func (s *Storage) Get(ctx context.Context, id string) (*entities.ProtoSource, error) {
	source, _, err := s.read(ctx, id)
	return source, err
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
	err := s.rows.Change(ctx, func(ctx context.Context, change *vaulted.Change) error {
		existing, before, err := s.read(ctx, id)
		if err != nil {
			return err
		}
		mutate(existing)
		updated = existing
		return s.put(ctx, change, before, existing)
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *Storage) Delete(ctx context.Context, id string) error {
	return s.rows.Change(ctx, func(ctx context.Context, change *vaulted.Change) error {
		_, set, err := s.read(ctx, id)
		if err != nil {
			return err
		}
		if err := dbErrors.RequireRow(s.queries(ctx).DeleteSource(ctx, id)); err != nil {
			return err
		}
		return change.Remove(ctx, set)
	})
}

func (s *Storage) add(ctx context.Context, change *vaulted.Change, sources []*entities.ProtoSource) error {
	for _, source := range sources {
		if err := s.put(ctx, change, vaulted.Set{}, source); err != nil {
			return err
		}
	}
	return nil
}

// put saves source and the secrets that differ from those it had before. A source whose token is lost stays marked until
// it gets a new one or its mark is cleared.
func (s *Storage) put(ctx context.Context, change *vaulted.Change, before vaulted.Set, source *entities.ProtoSource) error {
	if before.Lost() && !source.SecretsMissing {
		before = vaulted.Set{}
	}
	secrets := secretsOf(source)
	key, err := change.Put(ctx, before, secrets)
	if err != nil {
		return err
	}
	source.SecretsMissing = vaulted.Set{Key: key, Values: secrets}.Lost()
	params, err := fromSource(source)
	if err != nil {
		return err
	}
	params.SecretsKey = key
	return dbErrors.Translate(s.queries(ctx).PutSource(ctx, params))
}

func (s *Storage) read(ctx context.Context, id string) (*entities.ProtoSource, vaulted.Set, error) {
	row, err := s.queries(ctx).GetSource(ctx, id)
	if err != nil {
		return nil, vaulted.Set{}, dbErrors.Translate(err)
	}
	return s.load(ctx, row)
}

// load completes a row with its secrets.
func (s *Storage) load(ctx context.Context, row sqlcgen.SourceRow) (*entities.ProtoSource, vaulted.Set, error) {
	row, set, err := vaulted.Read(ctx, s.rows, row,
		func(row sqlcgen.SourceRow) *string { return row.SecretsKey },
		func(ctx context.Context) (sqlcgen.SourceRow, error) { return s.queries(ctx).GetSource(ctx, row.ID) },
	)
	if err != nil {
		return nil, set, dbErrors.Translate(err)
	}
	source, err := toSource(row, set.Values)
	if err != nil {
		return nil, set, err
	}
	source.SecretsMissing = set.Lost()
	return source, set, nil
}

// loadAll leaves out a row that is deleted meanwhile.
func (s *Storage) loadAll(ctx context.Context, rows []sqlcgen.SourceRow) (entities.ProtoSources, error) {
	out := make(entities.ProtoSources, 0, len(rows))
	for _, row := range rows {
		source, _, err := s.load(ctx, row)
		if errors.Is(err, dbErrors.NotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		out = append(out, source)
	}
	return out, nil
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.rows.DB.Queryer(ctx))
}
