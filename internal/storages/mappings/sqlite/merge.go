// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"fmt"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/storages/mappings/sqlite/sqlcgen"
)

// target is what one mapping maps: a pattern of a source.
type target struct {
	pattern  string
	sourceID string
}

// mergeRows returns the rows that add mappings to the stored ones. One with the target of a stored mapping updates it:
// it takes over the id and creation time, and the pin unless it brings its own.
func mergeRows(stored []sqlcgen.MappingRow, mappings entities.SubjectMappings) ([]sqlcgen.MappingRow, *entities.SubjectMappingMergeResult, error) {
	if err := checkTargets(mappings); err != nil {
		return nil, nil, err
	}
	known := make(map[target]sqlcgen.MappingRow, len(stored))
	for _, row := range stored {
		known[target{row.Pattern, row.SourceID}] = row
	}

	result := &entities.SubjectMappingMergeResult{}
	rows := make([]sqlcgen.MappingRow, len(mappings))
	for i, m := range mappings {
		rows[i] = fromMapping(m)
		previous, ok := known[target{m.Pattern, m.SourceID}]
		if !ok {
			result.Created++
			continue
		}
		rows[i].ID, rows[i].CreatedAt = previous.ID, previous.CreatedAt
		if rows[i].PinnedFingerprint == nil {
			rows[i].PinnedFingerprint = previous.PinnedFingerprint
		}
		result.Updated++
	}
	return rows, result, nil
}

// checkTargets refuses a set that maps one target twice.
func checkTargets(mappings entities.SubjectMappings) error {
	seen := make(map[target]bool, len(mappings))
	for _, m := range mappings {
		key := target{m.Pattern, m.SourceID}
		if seen[key] {
			return fmt.Errorf("%w: pattern %q, source %q", errs.ErrMappingDuplicateInBatch, m.Pattern, m.SourceID)
		}
		seen[key] = true
	}
	return nil
}
