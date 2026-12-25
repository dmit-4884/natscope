// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package bookmarks is the storage contract for bookmarks.
package bookmarks

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps bookmarks. Those of a connection go with it.
type Storage interface {
	// Add stores a bookmark and returns it, or the one the message has already; errs.ErrSavedConnectionNotFound when the
	// connection is gone.
	Add(ctx context.Context, bookmark *entities.Bookmark) (*entities.Bookmark, error)

	// List returns every bookmark of a connection, last added first.
	List(ctx context.Context, connectionID string) ([]*entities.Bookmark, error)

	// Update stores the note mutate leaves; the message of a bookmark does not change. errs.ErrBookmarkNotFound when there is
	// no such bookmark.
	Update(ctx context.Context, id string, mutate func(existing *entities.Bookmark)) (*entities.Bookmark, error)

	// Delete removes a bookmark; errs.ErrBookmarkNotFound when there is none.
	Delete(ctx context.Context, id string) error
}
