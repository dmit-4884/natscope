// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/bookmarks/sqlite/sqlcgen"
)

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
