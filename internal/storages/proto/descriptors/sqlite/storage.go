// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"context"

	"github.com/altessa-s/go-atlas-core/collections/slices"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/proto/descriptors/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/proto/descriptors"
)

var _ storage.Storage = (*Storage)(nil)

var dbErrors = sqlitedb.Errors{
	NotFound:      errs.ErrProtoDescriptorNotFound,
	MissingParent: errs.ErrProtoSourceNotFound,
}

// Storage is the SQLite proto schema storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the proto schema storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Save(ctx context.Context, in *entities.ProtoDescriptor) error {
	return dbErrors.Translate(s.queries(ctx).PutSchema(ctx, fromDescriptor(in)))
}

func (s *Storage) Get(ctx context.Context, sourceID, revision string) (*entities.ProtoDescriptor, error) {
	row, err := s.queries(ctx).GetSchema(ctx, sqlcgen.GetSchemaParams{SourceID: sourceID, Revision: revision})
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return toDescriptor(row), nil
}

func (s *Storage) GetByFingerprint(ctx context.Context, sourceID, fingerprint string) (*entities.ProtoDescriptor, error) {
	row, err := s.queries(ctx).GetSchemaByFingerprint(ctx,
		sqlcgen.GetSchemaByFingerprintParams{SourceID: sourceID, Fingerprint: fingerprint})
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return toDescriptor(row), nil
}

func (s *Storage) ListRevisions(ctx context.Context, sourceID string) ([]entities.SchemaRevision, error) {
	rows, err := s.queries(ctx).ListRevisions(ctx, sourceID)
	return slices.To(rows, toRevision), err
}

func (s *Storage) Delete(ctx context.Context, sourceID, revision string) error {
	return s.queries(ctx).DeleteSchema(ctx, sqlcgen.DeleteSchemaParams{SourceID: sourceID, Revision: revision})
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}
