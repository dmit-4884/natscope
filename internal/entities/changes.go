// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// Changes are what an import does to the stored items of one kind.
type Changes[T any] struct {
	// Save are the items to store, in place of the ones with the same ids or as new ones.
	Save []T
	// Delete are the ids of the items to remove; one that is gone already is fine.
	Delete []string
}
