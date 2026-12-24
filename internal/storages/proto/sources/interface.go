// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package sources is the storage contract for proto sources.
package sources

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps proto sources; their tokens go to the vault.
type Storage interface {
	// Save adds sources, all of them or none; errs.ErrProtoSourceNameAlreadyInUse when a name is taken.
	Save(ctx context.Context, sources ...*entities.ProtoSource) error

	// Apply makes changes, all of them or none, and returns the sources it replaced or removed as they were; the removed
	// ones go with their tokens, schemas, files and conflicts. errs.ErrProtoSourceNameAlreadyInUse when a name is taken.
	Apply(ctx context.Context, changes entities.Changes[*entities.ProtoSource]) (entities.ProtoSources, error)

	// Get returns a source; errs.ErrProtoSourceNotFound when there is none.
	Get(ctx context.Context, id string) (*entities.ProtoSource, error)

	// List returns one page of sources, newest first.
	List(ctx context.Context, in *entities.ProtoSourcesList) (*entities.List[entities.ProtoSources], error)

	// ListAll returns every source, oldest first.
	ListAll(ctx context.Context) (entities.ProtoSources, error)

	// Update applies mutate to a source in one transaction; errs.ErrProtoSourceNotFound when there is none,
	// errs.ErrProtoSourceNameAlreadyInUse when the new name is taken.
	Update(ctx context.Context, id string, mutate func(existing *entities.ProtoSource)) (*entities.ProtoSource, error)

	// Delete removes a source with its token, schemas, files and conflicts; errs.ErrProtoSourceNotFound when there is
	// none.
	Delete(ctx context.Context, id string) error
}
