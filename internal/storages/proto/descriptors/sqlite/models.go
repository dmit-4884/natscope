// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/proto/descriptors/sqlite/sqlcgen"
)

func toDescriptor(r sqlcgen.SchemaRow) *entities.ProtoDescriptor {
	return &entities.ProtoDescriptor{
		SourceID:        r.SourceID,
		Revision:        r.Revision,
		DescriptorSet:   r.DescriptorSet,
		Fingerprint:     r.Fingerprint,
		MessageTypes:    r.MessageTypes,
		TargetFiles:     r.TargetFiles,
		CompiledAt:      r.CompiledAt,
		CompileSettings: r.CompileSettings,
		FilesDigest:     r.FilesDigest,
	}
}

func toRevision(r sqlcgen.ListRevisionsRow) entities.SchemaRevision {
	return entities.SchemaRevision{
		Revision:     r.Revision,
		Fingerprint:  r.Fingerprint,
		CompiledAt:   r.CompiledAt,
		MessageCount: int32(r.MessageCount), //nolint:gosec // bounded by the size of the schema
	}
}

func fromDescriptor(d *entities.ProtoDescriptor) sqlcgen.PutSchemaParams {
	return sqlcgen.PutSchemaParams{
		SourceID:        d.SourceID,
		Revision:        d.Revision,
		Fingerprint:     d.Fingerprint,
		MessageTypes:    d.MessageTypes,
		TargetFiles:     d.TargetFiles,
		CompileSettings: d.CompileSettings,
		FilesDigest:     d.FilesDigest,
		CompiledAt:      d.CompiledAt,
		DescriptorSet:   d.DescriptorSet,
	}
}
