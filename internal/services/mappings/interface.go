// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mappings

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"
)

// ChangeNotifier tells of changed mappings.
type ChangeNotifier interface {
	// SetOnChangeCallback registers cb to run after every successful mapping mutation.
	SetOnChangeCallback(cb func())
}

// Service defines the interface for subject mappings management.
// Implementations must be thread-safe for concurrent access.
type Service interface {
	// Create creates a new subject mapping.
	// Returns errs.ErrMappingSourceIDRequired if source_id is empty.
	// Returns errs.ErrMappingPatternAlreadyInUse if (pattern, source_id) exists.
	Create(ctx context.Context, in *entities.SubjectMappingCreate) (*entities.SubjectMapping, error)

	// ValidateCreate checks in as Create would, without saving it; a taken (pattern, source_id) is not checked.
	ValidateCreate(in *entities.SubjectMappingCreate) error

	// Get retrieves a mapping by Id.
	// Returns errs.ErrMappingNotFound if not found.
	Get(ctx context.Context, id string) (*entities.SubjectMapping, error)

	// Update updates an existing mapping.
	// Returns errs.ErrMappingNotFound if not found.
	Update(ctx context.Context, in *entities.SubjectMappingUpdate) (*entities.SubjectMapping, error)

	// List returns mappings for user with pagination.
	List(ctx context.Context, in *entities.SubjectMappingsList) (*entities.List[entities.SubjectMappings], error)

	// Delete deletes a mapping by Id.
	// Returns errs.ErrMappingNotFound if not found.
	Delete(ctx context.Context, id string) error

	// Merge adds items, all at once. One that maps the pattern and source of a stored mapping updates it and keeps its pin
	// unless it brings its own; the other stored mappings stay.
	Merge(ctx context.Context, items []*entities.SubjectMappingCreate) (*entities.SubjectMappingMergeResult, error)

	// Import makes changes in the transaction on ctx. finish makes them take effect; call it after the commit.
	Import(ctx context.Context, changes entities.Changes[*entities.SubjectMapping]) (finish func(ctx context.Context), err error)

	// ListAll returns every mapping, oldest first.
	ListAll(ctx context.Context) (entities.SubjectMappings, error)

	// Resolver returns the current immutable mapping resolver; safe to hold
	// across goroutines. Swapped atomically on every mutation.
	Resolver(ctx context.Context) *natssubject.MappingResolver
}
