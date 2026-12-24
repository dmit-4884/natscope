// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package sections holds one Section adapter per domain (connections, proto
// sources, mappings, templates, settings), each secret-free by design.
//
// The item DTOs are the private wire shape of the export file (kept local so the
// on-disk format can evolve independently).
package sections

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/altessa-s/go-atlas-core/collections/slices"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
	slicesx "slices"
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

// decodeItems parses the envelope; problem tells why it cannot. A section without a version or a list, such as null or
// {"version": 1}, is refused: on replace it would read as "delete everything". An empty list says so, and so does
// "items": null, which files of version 1 hold for a section without entries.
func decodeItems[T any](raw json.RawMessage) (items []T, problem string) {
	var p struct {
		Version int             `json:"version"`
		Items   json.RawMessage `json:"items"`
	}
	if err := json.Unmarshal(raw, &p); err != nil || p.Version < 1 {
		return nil, sectionDamaged
	}
	if p.Version > sectionVersion {
		return nil, sectionNewer
	}
	if p.Items == nil {
		return nil, sectionDamaged
	}
	var texts []json.RawMessage
	if json.Unmarshal(p.Items, &texts) != nil {
		return nil, sectionDamaged
	}
	for _, text := range texts {
		var item T
		if err := json.Unmarshal(text, &item); err != nil {
			return nil, damageOf(text, err)
		}
		items = append(items, item)
	}
	return items, ""
}

// damageOf says what is wrong with an item, as far as it is known.
func damageOf(item json.RawMessage, err error) string {
	known, ok := errors.AsType[*errs.InvalidRequestError](err)
	var named struct {
		Name string `json:"name"`
	}
	if !ok || json.Unmarshal(item, &named) != nil {
		return sectionDamaged
	}
	return fmt.Sprintf("%s: %s", cmp.Or(named.Name, "(no name)"), known.Reason)
}

const (
	sectionDamaged = "this section of the file is damaged"
	sectionNewer   = "this section comes from a newer version of natscope: update natscope to import it"
)

// refused is the plan of a section that cannot be imported at all.
func refused(problem string) workspacesvc.Plan {
	return workspacesvc.Plan{Report: entities.WorkspaceSectionReport{Problems: []entities.WorkspaceNote{{Text: problem}}}}
}

// matching pairs the items T of a file with the stored ones E and makes what an import saves of them.
type matching[T, E any] struct {
	// key and storedKey are equal for an item and the stored one it stands for.
	key       func(T) string
	storedKey func(E) string
	name      func(T) string
	stored    func(E) (entry entities.BaseEntity, name string)
	// repeats allows several items of one key, paired in the order of both lists.
	repeats bool
	// merge makes the entity to save for item. found says that stored stands for it already. An error refuses the item.
	merge func(item T, stored E, found bool) (merged[E], error)
}

// merged is what comes of one item of the file.
type merged[E any] struct {
	entity E
	// changed tells whether entity differs from the stored one.
	changed bool
	// skip is why the item cannot be imported while the others can.
	skip     string
	warnings []string
}

// plan compares the file with what is stored and returns the changes with their report and basis, see workspacesvc.Plan.
// Nothing is saved.
func (m matching[T, E]) plan(
	items []T, all []E, strategy entities.WorkspaceStrategy,
) (changes entities.Changes[E], report entities.WorkspaceSectionReport, basis []string) {
	left := slices.GroupBy(all, m.storedKey)
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		key, name := m.key(item), cmp.Or(m.name(item), "(no name)")
		if seen[key] && !m.repeats {
			report.Problems = append(report.Problems, entities.WorkspaceNote{Item: name, Text: "the file has it twice"})
			continue
		}
		seen[key] = true

		var stored E
		same := left[key]
		found := len(same) > 0
		if found {
			stored, left[key] = same[0], same[1:]
		}
		out, err := m.merge(item, stored, found)
		if err != nil {
			report.Problems = append(report.Problems, entities.WorkspaceNote{Item: name, Text: err.Error()})
			continue
		}
		for _, warning := range out.warnings {
			report.Warnings = append(report.Warnings, entities.WorkspaceNote{Item: name, Text: warning})
		}
		switch {
		case out.skip != "":
			report.Skipped = append(report.Skipped, entities.WorkspaceNote{Item: name, Text: out.skip})
		case !found:
			report.Added = append(report.Added, name)
			changes.Save = append(changes.Save, out.entity)
		case out.changed:
			report.Changed = append(report.Changed, name)
			entry, _ := m.stored(stored)
			basis = append(basis, versionOf(entry))
			changes.Save = append(changes.Save, out.entity)
		default:
			report.Unchanged = append(report.Unchanged, name)
		}
	}
	if strategy == entities.WorkspaceStrategyReplace {
		for _, stored := range all {
			key := m.storedKey(stored)
			entry, name := m.stored(stored)
			if slicesx.ContainsFunc(left[key], func(e E) bool { other, _ := m.stored(e); return other.Id == entry.Id }) {
				report.Deleted = append(report.Deleted, name)
				basis = append(basis, versionOf(entry))
				changes.Delete = append(changes.Delete, entry.Id)
			}
		}
	}
	return changes, report, basis
}

// versionOf changes with every edit of a stored entry.
func versionOf(entry entities.BaseEntity) string {
	return entry.Id + "@" + entry.UpdatedAt.UTC().Format(time.RFC3339Nano)
}

// same tells whether two export shapes write the same file.
func same(a, b any) bool {
	left, leftErr := json.Marshal(a)
	right, rightErr := json.Marshal(b)
	return leftErr == nil && rightErr == nil && bytes.Equal(left, right)
}
