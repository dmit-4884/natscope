// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package sqlite keeps bookmarks in SQLite.
package sqlite

import (
	"context"
	"time"

	"github.com/altessa-s/go-atlas-core/collections/slices"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/bookmarks/sqlite/sqlcgen"

	storage "github.com/dmit-4884/natscope/internal/storages/bookmarks"
)

var _ storage.Storage = (*Storage)(nil)

var dbErrors = sqlitedb.Errors{
	NotFound:      errs.ErrBookmarkNotFound,
	MissingParent: errs.ErrSavedConnectionNotFound,
}

// Storage is the SQLite bookmark storage.
type Storage struct {
	db *sqlitedb.DB
}

// New returns the bookmark storage of db.
func New(db *sqlitedb.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Add(ctx context.Context, bookmark *entities.Bookmark) (*entities.Bookmark, error) {
	return sqlitedb.Transact(ctx, s.db, func(ctx context.Context) (*entities.Bookmark, error) {
		in := fromBookmark(bookmark)
		if err := s.queries(ctx).AddBookmark(ctx, in); err != nil {
			return nil, dbErrors.Translate(err)
		}
		row, err := s.queries(ctx).FindBookmark(ctx, sqlcgen.FindBookmarkParams{
			ConnectionID: in.ConnectionID, Stream: in.Stream, StreamCreatedAt: in.StreamCreatedAt, Sequence: in.Sequence,
		})
		if err != nil {
			return nil, dbErrors.Translate(err)
		}
		return toBookmark(row), nil
	})
}

func (s *Storage) List(ctx context.Context, connectionID string) ([]*entities.Bookmark, error) {
	rows, err := s.queries(ctx).ListBookmarks(ctx, connectionID)
	return slices.To(rows, toBookmark), err
}

func (s *Storage) SetNote(ctx context.Context, id, note string) (*entities.Bookmark, error) {
	row, err := s.queries(ctx).SetNote(ctx, sqlcgen.SetNoteParams{ID: id, Note: note, UpdatedAt: time.Now().UnixMilli()})
	if err != nil {
		return nil, dbErrors.Translate(err)
	}
	return toBookmark(row), nil
}

func (s *Storage) Delete(ctx context.Context, id string) error {
	return dbErrors.RequireRow(s.queries(ctx).DeleteBookmark(ctx, id))
}

func (s *Storage) queries(ctx context.Context) *sqlcgen.Queries {
	return sqlcgen.New(s.db.Queryer(ctx))
}

func toBookmark(r sqlcgen.BookmarkRow) *entities.Bookmark {
	return &entities.Bookmark{
		Id:              r.ID,
		CreatedAt:       time.UnixMilli(r.CreatedAt).UTC(),
		UpdatedAt:       time.UnixMilli(r.UpdatedAt).UTC(),
		ConnectionID:    r.ConnectionID,
		StreamName:      r.Stream,
		StreamCreatedAt: time.UnixMilli(r.StreamCreatedAt).UTC(),
		Sequence:        r.Sequence,
		Subject:         r.Subject,
		MessageTime:     time.UnixMilli(r.MessageTime).UTC(),
		Note:            r.Note,
	}
}

func fromBookmark(b *entities.Bookmark) sqlcgen.AddBookmarkParams {
	return sqlcgen.AddBookmarkParams{
		ID:              b.Id,
		ConnectionID:    b.ConnectionID,
		Stream:          b.StreamName,
		StreamCreatedAt: b.StreamCreatedAt.UnixMilli(),
		Sequence:        b.Sequence,
		Subject:         b.Subject,
		MessageTime:     b.MessageTime.UnixMilli(),
		Note:            b.Note,
		CreatedAt:       b.CreatedAt.UnixMilli(),
		UpdatedAt:       b.UpdatedAt.UnixMilli(),
	}
}
