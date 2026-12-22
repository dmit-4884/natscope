// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package conflicts is the storage contract for clashes between proto sources.
package conflicts

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps the conflicts the latest schema reload found.
type Storage interface {
	// ReplaceAll stores conflicts in place of the previous ones.
	ReplaceAll(ctx context.Context, conflicts entities.SchemaConflicts) error

	// ListAll returns the conflicts in the order they were stored.
	ListAll(ctx context.Context) (entities.SchemaConflicts, error)
}
