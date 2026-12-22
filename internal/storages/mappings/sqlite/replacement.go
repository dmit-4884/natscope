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

// replacement is the difference between the stored mappings and the set that replaces them.
type replacement struct {
	put    []sqlcgen.MappingRow
	remove []string
	result entities.SubjectMappingReplaceResult
}

// planReplacement puts mappings in place of the stored ones; with keepMatching those of the same target stay the same
// mapping.
func planReplacement(stored []sqlcgen.MappingRow, mappings entities.SubjectMappings, keepMatching bool) (replacement, error) {
	kept := make(map[target]sqlcgen.MappingRow, len(stored))
	if keepMatching {
		for _, row := range stored {
			kept[target{row.Pattern, row.SourceID}] = row
		}
	}

	plan := replacement{put: make([]sqlcgen.MappingRow, 0, len(mappings))}
	seen := make(map[target]bool, len(mappings))
	for _, m := range mappings {
		key := target{m.Pattern, m.SourceID}
		if seen[key] {
			return replacement{}, fmt.Errorf("%w: pattern %q, source %q", errs.ErrMappingDuplicateInBatch, m.Pattern, m.SourceID)
		}
		seen[key] = true

		row := fromMapping(m)
		if previous, ok := kept[key]; ok {
			row.ID, row.CreatedAt = previous.ID, previous.CreatedAt
			if row.PinnedFingerprint == nil {
				row.PinnedFingerprint = previous.PinnedFingerprint
			}
			plan.result.Updated++
		} else {
			plan.result.Created++
		}
		plan.put = append(plan.put, row)
	}
	for _, row := range stored {
		if !keepMatching || !seen[target{row.Pattern, row.SourceID}] {
			plan.remove = append(plan.remove, row.ID)
		}
	}
	plan.result.Deleted = len(plan.remove)
	return plan, nil
}
