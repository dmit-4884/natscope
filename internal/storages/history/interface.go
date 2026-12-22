// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package history is the storage contract for publish history.
package history

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps publish history entries.
type Storage interface {
	// Save adds an entry.
	Save(ctx context.Context, in *entities.PublishHistory) error

	// List returns one page of the entries that match the filters, newest first.
	List(ctx context.Context, in *entities.PublishHistoryList) (*entities.List[entities.PublishHistories], error)

	// Prune keeps the newest limit entries once more than limit+slack exist and returns how many it removed.
	Prune(ctx context.Context, limit, slack int) (int64, error)
}
