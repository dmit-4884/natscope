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
	"github.com/dmit-4884/natscope/internal/storages/connections/sqlite/sqlcgen"
	"github.com/dmit-4884/natscope/internal/storages/vaulted"

	storage "github.com/dmit-4884/natscope/internal/storages/connections"
)

var _ storage.Storage = (*Storage)(nil)

var dbErrors = sqlitedb.Errors{
	NotFound:  errs.ErrSavedConnectionNotFound,
	Duplicate: errs.ErrConnectionNameAlreadyInUse,
}

// Storage is the SQLite connection storage.
type Storage struct {
	rows vaulted.Rows
}

// New returns the connection storage of db, which keeps secrets in vault.
func New(db *sqlitedb.DB, vault secrets.Vault) *Storage {
	return &Storage{rows: vaulted.Rows{DB: db, Vault: vault, Namespace: vaulted.Connections}}
}

func (s *Storage) Save(ctx context.Context, connections ...*entities.SavedConnection) error {
	return s.rows.Change(ctx, func(ctx context.Context, change *vaulted.Change) error { return s.add(ctx, change, connections) })
}

func (s *Storage) Apply(ctx context.Context, changes entities.Changes[*entities.SavedConnection]) (entities.SavedConnections, error) {
	var before entities.SavedConnections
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
			if _, err := s.queries(ctx).DeleteConnection(ctx, id); err != nil {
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

func (s *Storage) Get(ctx context.Context, id string) (*entities.SavedConnection, error) {
	connection, _, err := s.read(ctx, id)
	return connection, err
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
	mutate func(existing *entities.SavedConnection) error,
) (*entities.SavedConnection, error) {
	var updated *entities.SavedConnection
	err := s.rows.Change(ctx, func(ctx context.Context, change *vaulted.Change) error {
		existing, before, err := s.read(ctx, id)
		if err != nil {
			return err
		}
		probed := existing.Meta != nil
		if err := mutate(existing); err != nil {
			return err
		}
		updated = existing
		if err := s.put(ctx, change, before, existing); err != nil {
			return err
		}
		if probed && existing.Meta == nil {
			return dbErrors.RequireRow(s.queries(ctx).PutProbe(ctx, sqlcgen.PutProbeParams{ID: id}))
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *Storage) SaveProbe(ctx context.Context, id string, probe *entities.ConnectionMeta) error {
	return dbErrors.RequireRow(s.queries(ctx).PutProbe(ctx, fromProbe(id, probe)))
}

func (s *Storage) Delete(ctx context.Context, id string) error {
	return s.rows.Change(ctx, func(ctx context.Context, change *vaulted.Change) error {
		_, set, err := s.read(ctx, id)
		if err != nil {
			return err
		}
		if err := dbErrors.RequireRow(s.queries(ctx).DeleteConnection(ctx, id)); err != nil {
			return err
		}
		return change.Remove(ctx, set)
	})
}

func (s *Storage) add(ctx context.Context, change *vaulted.Change, connections []*entities.SavedConnection) error {
	for _, connection := range connections {
		if err := s.put(ctx, change, vaulted.Set{}, connection); err != nil {
			return err
		}
	}
	return nil
}

// put saves connection and the secrets that differ from those it had before. A connection whose secrets are lost stays
// marked until it gets new ones, needs none or its mark is cleared.
func (s *Storage) put(ctx context.Context, change *vaulted.Change, before vaulted.Set, connection *entities.SavedConnection) error {
	if before.Lost() && (!connection.SecretsMissing || !connection.TakesSecrets()) {
		before = vaulted.Set{}
	}
	secrets := secretsOf(connection)
	key, err := change.Put(ctx, before, secrets)
	if err != nil {
		return err
	}
	connection.SecretsMissing = vaulted.Set{Key: key, Values: secrets}.Lost()
	params := fromConnection(connection)
	params.SecretsKey = key
	return dbErrors.Translate(s.queries(ctx).PutConnection(ctx, params))
}

func (s *Storage) read(ctx context.Context, id string) (*entities.SavedConnection, vaulted.Set, error) {
	row, err := s.queries(ctx).GetConnection(ctx, id)
	if err != nil {
		return nil, vaulted.Set{}, dbErrors.Translate(err)
	}
	return s.load(ctx, row)
}

// load completes a row with its secrets.
func (s *Storage) load(ctx context.Context, row sqlcgen.ConnectionRow) (*entities.SavedConnection, vaulted.Set, error) {
	row, set, err := vaulted.Read(ctx, s.rows, row,
		func(row sqlcgen.ConnectionRow) *string { return row.SecretsKey },
		func(ctx context.Context) (sqlcgen.ConnectionRow, error) {
			return s.queries(ctx).GetConnection(ctx, row.ID)
		},
	)
	if err != nil {
		return nil, set, dbErrors.Translate(err)
	}
	connection := toConnection(row, set.Values)
	connection.SecretsMissing = set.Lost()
	return connection, set, nil
}

// loadAll leaves out a row that is deleted meanwhile.
func (s *Storage) loadAll(ctx context.Context, rows []sqlcgen.ConnectionRow) (entities.SavedConnections, error) {
	out := make(entities.SavedConnections, 0, len(rows))
	for _, row := range rows {
		connection, _, err := s.load(ctx, row)
		if errors.Is(err, dbErrors.NotFound) {
			continue
		}
		if err != nil {
			return nil, err
		}
		out = append(out, connection)
	}
	return out, nil
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.rows.DB.Queryer(ctx))
}
