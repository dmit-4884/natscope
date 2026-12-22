// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package layouts is the storage contract for sidebar layouts, one per saved connection.
package layouts

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps sidebar layouts. A layout goes away together with its connection.
type Storage interface {
	// Get returns the connection's layout; errs.ErrSidebarLayoutNotFound when none was saved.
	Get(ctx context.Context, connectionID string) (*entities.SidebarLayout, error)

	// Update applies mutate to the connection's layout, or to an empty one when none was saved, in one transaction;
	// errs.ErrSavedConnectionNotFound when the connection is not saved.
	Update(ctx context.Context, connectionID string, mutate func(existing *entities.SidebarLayout)) (*entities.SidebarLayout, error)
}
