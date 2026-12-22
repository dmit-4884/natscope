// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/proto/conflicts/sqlite/sqlcgen"
)

func toConflict(r sqlcgen.ConflictRow) *entities.SchemaConflict {
	return &entities.SchemaConflict{
		Kind:     entities.ConflictKind(r.Kind),
		Severity: entities.ConflictSeverity(r.Severity),
		Symbol:   r.Symbol,
		First:    entities.SchemaRef{SourceID: r.FirstSourceID, Revision: r.FirstRevision, File: r.FirstFile},
		Second:   entities.SchemaRef{SourceID: r.SecondSourceID, Revision: r.SecondRevision, File: r.SecondFile},
		Reason:   r.Reason,
	}
}

func fromConflict(ordinal int, c *entities.SchemaConflict) sqlcgen.InsertConflictParams {
	return sqlcgen.InsertConflictParams{
		Ordinal:        int64(ordinal),
		Kind:           string(c.Kind),
		Severity:       string(c.Severity),
		Symbol:         c.Symbol,
		FirstSourceID:  c.First.SourceID,
		FirstRevision:  c.First.Revision,
		FirstFile:      c.First.File,
		SecondSourceID: c.Second.SourceID,
		SecondRevision: c.Second.Revision,
		SecondFile:     c.Second.File,
		Reason:         c.Reason,
	}
}
