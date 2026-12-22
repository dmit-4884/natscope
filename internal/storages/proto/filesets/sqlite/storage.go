// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/proto/filesets/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/proto/filesets"
)

var _ storage.Storage = (*Storage)(nil)

var dbErrors = sqlitedb.Errors{
	NotFound:      errs.ErrProtoFileSetNotFound,
	MissingParent: errs.ErrProtoSourceNotFound,
}

// Storage is the SQLite proto file storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the proto file storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Save(ctx context.Context, in *entities.ProtoFileSet) error {
	return s.db.WithTransaction(ctx, func(ctx context.Context) error {
		if err := s.Delete(ctx, in.SourceID, in.Revision); err != nil {
			return err
		}
		queries := s.queries(ctx)
		if err := queries.InsertFileSet(ctx, fromFileSet(in)); err != nil {
			return dbErrors.Translate(err)
		}
		for _, file := range filesOf(in) {
			if err := queries.InsertFile(ctx, file); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Storage) Get(ctx context.Context, sourceID, revision string) (*entities.ProtoFileSet, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.ProtoFileSet, error) {
		set, err := s.queries(ctx).GetFileSet(ctx, sqlcgen.GetFileSetParams{SourceID: sourceID, Revision: revision})
		if err != nil {
			return nil, dbErrors.Translate(err)
		}
		files, err := s.queries(ctx).ListFiles(ctx, sqlcgen.ListFilesParams{SourceID: sourceID, Revision: revision})
		return toFileSet(set, files), err
	})
}

func (s *Storage) Delete(ctx context.Context, sourceID, revision string) error {
	return s.queries(ctx).DeleteFileSet(ctx, sqlcgen.DeleteFileSetParams{SourceID: sourceID, Revision: revision})
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
