// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/mappings/sqlite/sqlcgen"
)

func toMapping(r sqlcgen.MappingRow) *entities.SubjectMapping {
	return &entities.SubjectMapping{
		Id:                r.ID,
		CreatedAt:         time.UnixMilli(r.CreatedAt).UTC(),
		UpdatedAt:         time.UnixMilli(r.UpdatedAt).UTC(),
		Pattern:           r.Pattern,
		MessageType:       r.MessageType,
		SourceID:          r.SourceID,
		PinnedFingerprint: r.PinnedFingerprint,
		Framing: entities.Framing{
			Kind:     entities.FramingKind(r.FramingKind),
			SchemaID: r.FramingSchemaID,
			Prefix:   r.FramingPrefix,
			Suffix:   r.FramingSuffix,
		},
	}
}

func fromMapping(m *entities.SubjectMapping) sqlcgen.MappingRow {
	return sqlcgen.MappingRow{
		ID:                m.Id,
		Pattern:           m.Pattern,
		SourceID:          m.SourceID,
		MessageType:       m.MessageType,
		PinnedFingerprint: m.PinnedFingerprint,
		FramingKind:       string(m.Framing.Kind),
		FramingSchemaID:   m.Framing.SchemaID,
		FramingPrefix:     m.Framing.Prefix,
		FramingSuffix:     m.Framing.Suffix,
		CreatedAt:         m.CreatedAt.UnixMilli(),
		UpdatedAt:         m.UpdatedAt.UnixMilli(),
	}
}
