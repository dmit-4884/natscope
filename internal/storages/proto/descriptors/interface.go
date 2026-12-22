// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package descriptors is the storage contract for compiled proto schemas.
package descriptors

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps the compiled schemas of proto sources, one per revision. They go away together with their source.
type Storage interface {
	// Save stores a schema in place of the one of the same source and revision; errs.ErrProtoSourceNotFound when the
	// source is gone.
	Save(ctx context.Context, in *entities.ProtoDescriptor) error

	// Get returns the schema of a revision; errs.ErrProtoDescriptorNotFound when none is stored.
	Get(ctx context.Context, sourceID, revision string) (*entities.ProtoDescriptor, error)

	// GetByFingerprint returns the schema with this content; errs.ErrProtoDescriptorNotFound when none is stored.
	GetByFingerprint(ctx context.Context, sourceID, fingerprint string) (*entities.ProtoDescriptor, error)

	// ListRevisions describes the stored schemas of a source, last compiled first, without loading them.
	ListRevisions(ctx context.Context, sourceID string) ([]entities.SchemaRevision, error)

	// Delete removes the schema of a revision, if there is one.
	Delete(ctx context.Context, sourceID, revision string) error
}
