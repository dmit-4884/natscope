// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package bookmarks keeps the messages users marked to find them again.
package bookmarks

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Service manages bookmarks; implementations must be thread-safe.
type Service interface {
	// Create bookmarks a stored message; a message that has a bookmark keeps it. It fails with errs.ErrMsgNotFound when
	// the message left the stream and with errs.ErrBookmarkOtherMessage when another one has its sequence.
	Create(ctx context.Context, in *entities.BookmarkCreate) (*entities.Bookmark, error)

	// List returns every bookmark of a connection, last added first.
	List(ctx context.Context, connectionID string) ([]*entities.Bookmark, error)

	// SetNote returns errs.ErrBookmarkNotFound if the bookmark is absent.
	SetNote(ctx context.Context, id, note string) (*entities.Bookmark, error)

	// Delete returns errs.ErrBookmarkNotFound if the bookmark is absent.
	Delete(ctx context.Context, id string) error
}
