// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package filesets is the storage contract for the raw files of proto sources.
package filesets

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps the raw files of proto sources, one set per revision. They go away together with their source.
type Storage interface {
	// Save stores a file set in place of the one of the same source and revision; errs.ErrProtoSourceNotFound when the
	// source is gone.
	Save(ctx context.Context, in *entities.ProtoFileSet) error

	// Get returns the file set of a revision with the files in path order; errs.ErrProtoFileSetNotFound when none is
	// stored.
	Get(ctx context.Context, sourceID, revision string) (*entities.ProtoFileSet, error)

	// Delete removes the file set of a revision, if there is one.
	Delete(ctx context.Context, sourceID, revision string) error
}
