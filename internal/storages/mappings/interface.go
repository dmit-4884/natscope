// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package mappings is the storage contract for subject mappings.
package mappings

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps subject mappings; a pattern is mapped once per proto source.
type Storage interface {
	// Save stores a mapping in place of the one with the same id; errs.ErrMappingPatternAlreadyInUse when the source already maps the pattern.
	Save(ctx context.Context, in *entities.SubjectMapping) error

	// Get returns a mapping; errs.ErrMappingNotFound when there is none.
	Get(ctx context.Context, id string) (*entities.SubjectMapping, error)

	// List returns one page of mappings, newest first.
	List(ctx context.Context, in *entities.SubjectMappingsList) (*entities.List[entities.SubjectMappings], error)

	// ListAll returns every mapping, oldest first.
	ListAll(ctx context.Context) (entities.SubjectMappings, error)

	// Update applies mutate to a mapping in one transaction and changes nothing when mutate fails;
	// errs.ErrMappingNotFound when there is none, errs.ErrMappingPatternAlreadyInUse when the source already maps the
	// new pattern.
	Update(ctx context.Context, id string, mutate func(existing *entities.SubjectMapping) error) (*entities.SubjectMapping, error)

	// Delete removes a mapping; errs.ErrMappingNotFound when there is none.
	Delete(ctx context.Context, id string) error

	// Merge adds mappings, all of them with new ids, in one transaction. One that maps the pattern and source of a stored
	// mapping updates that: it takes over the id and creation time, and the pin unless it brings its own. Other stored
	// mappings stay. errs.ErrMappingDuplicateInBatch when the set repeats a pattern and source.
	Merge(ctx context.Context, mappings entities.SubjectMappings) (*entities.SubjectMappingMergeResult, error)

	// ReplaceAll makes mappings the only ones in one transaction and returns how many there were before.
	// errs.ErrMappingDuplicateInBatch when the set repeats a pattern and source.
	ReplaceAll(ctx context.Context, mappings entities.SubjectMappings) (int64, error)
}
