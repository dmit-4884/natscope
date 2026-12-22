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

// planReplacement matches mappings with the stored ones by target.
func planReplacement(stored []sqlcgen.MappingRow, mappings entities.SubjectMappings) (replacement, error) {
	replaced := make(map[target]sqlcgen.MappingRow, len(stored))
	for _, row := range stored {
		replaced[target{row.Pattern, row.SourceID}] = row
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
		if previous, ok := replaced[key]; ok {
			row.ID, row.CreatedAt = previous.ID, previous.CreatedAt
			if row.PinnedFingerprint == nil {
				row.PinnedFingerprint = previous.PinnedFingerprint
			}
			delete(replaced, key)
			plan.result.Updated++
		} else {
			plan.result.Created++
		}
		plan.put = append(plan.put, row)
	}
	for _, row := range replaced {
		plan.remove = append(plan.remove, row.ID)
	}
	plan.result.Deleted = len(plan.remove)
	return plan, nil
}
