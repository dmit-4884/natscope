// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package connections is the storage contract for saved NATS connections.
package connections

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps saved connections; their secrets go to the vault.
type Storage interface {
	// Save adds connections, all of them or none; errs.ErrConnectionNameAlreadyInUse when a name is taken. The probe
	// result is not saved.
	Save(ctx context.Context, connections ...*entities.SavedConnection) error

	// Apply makes changes, all of them or none, and returns the connections it replaced or removed as they were.
	// errs.ErrConnectionNameAlreadyInUse when a name is taken. The probe results stay.
	Apply(ctx context.Context, changes entities.Changes[*entities.SavedConnection]) (entities.SavedConnections, error)

	// Get returns a connection; errs.ErrSavedConnectionNotFound when it is not saved.
	Get(ctx context.Context, id string) (*entities.SavedConnection, error)

	// Exists reports whether a connection is saved, without reading its secrets.
	Exists(ctx context.Context, id string) (bool, error)

	// List returns one page of connections, newest first.
	List(ctx context.Context, in *entities.SavedConnectionsList) (*entities.List[entities.SavedConnections], error)

	// ListAll returns every connection, oldest first.
	ListAll(ctx context.Context) (entities.SavedConnections, error)

	// ListNames returns the names of all connections, without reading their secrets.
	ListNames(ctx context.Context) ([]string, error)

	// Update applies mutate to a saved connection in one transaction; errs.ErrSavedConnectionNotFound when it is not
	// saved, errs.ErrConnectionNameAlreadyInUse when the new name is taken. A secret mutate removes leaves the vault,
	// and a removed Meta takes the last probe along. An error of mutate comes back as it is, and nothing changes.
	Update(ctx context.Context, id string, mutate func(existing *entities.SavedConnection) error) (*entities.SavedConnection, error)

	// SaveProbe replaces the latest probe result; errs.ErrSavedConnectionNotFound when the connection is not saved.
	SaveProbe(ctx context.Context, id string, probe *entities.ConnectionMeta) error

	// Delete removes a connection with its secrets and sidebar layout; errs.ErrSavedConnectionNotFound when it is not
	// saved.
	Delete(ctx context.Context, id string) error
}
