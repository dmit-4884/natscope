// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package sections holds one Section adapter per domain (connections, proto
// sources, mappings, templates, settings), each secret-free by design.
//
// The item DTOs are the private wire shape of the export file (kept local so the
// on-disk format can evolve independently).
package sections

import (
	"encoding/json"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// sectionVersion is the per-section payload version; bump on incompatible
// item-shape changes.
const sectionVersion = 1

// itemsPayload is the common `{version, items}` envelope for item-based
// sections.
type itemsPayload[T any] struct {
	Version int `json:"version"`
	Items   []T `json:"items"`
}

func newItemsPayload[T any](items []T) itemsPayload[T] {
	return itemsPayload[T]{Version: sectionVersion, Items: append([]T{}, items...)}
}

// decodeItems parses the envelope. A section without a version or a list, such as null or {"version": 1}, is refused:
// on replace it would read as "delete everything". An empty list says so, and so does "items": null, which files of
// version 1 hold for a section without entries.
func decodeItems[T any](raw json.RawMessage) ([]T, error) {
	var p struct {
		Version int             `json:"version"`
		Items   json.RawMessage `json:"items"`
	}
	if err := json.Unmarshal(raw, &p); err != nil || !supported(p.Version) || p.Items == nil {
		return nil, errs.ErrWorkspaceSectionInvalid
	}
	var items []T
	if err := json.Unmarshal(p.Items, &items); err != nil {
		return nil, errs.ErrWorkspaceSectionInvalid
	}
	return items, nil
}

func supported(version int) bool {
	return version >= 1 && version <= sectionVersion
}

// newcomers returns the items an import has to create. Merge leaves out those whose name exists, replace none; both
// report the names that do.
func newcomers[T any](
	items []T,
	name func(T) string,
	existing map[string]struct{},
	strategy entities.WorkspaceStrategy,
) (create []T, conflicts []string) {
	for _, item := range items {
		_, exists := existing[name(item)]
		if exists {
			conflicts = append(conflicts, name(item))
		}
		if !exists || strategy == entities.WorkspaceStrategyReplace {
			create = append(create, item)
		}
	}
	return create, conflicts
}

// checkEach runs check on every item and refuses a name used twice; it runs before an import changes anything.
func checkEach[T any](items []T, name func(T) string, taken error, check func(T) error) error {
	seen := make(map[string]struct{}, len(items))
	for _, item := range items {
		if err := check(item); err != nil {
			return &errs.WorkspaceItemError{Item: name(item), Cause: err}
		}
		if _, twice := seen[name(item)]; twice {
			return &errs.WorkspaceItemError{Item: name(item), Cause: taken}
		}
		seen[name(item)] = struct{}{}
	}
	return nil
}
