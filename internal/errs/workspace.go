// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package errs

import (
	"errors"
	"fmt"
)

// Workspace export/import domain errors.
var (
	// ErrWorkspaceInvalidFile means the import payload is not a valid workspace
	// file (bad JSON or missing envelope).
	ErrWorkspaceInvalidFile = errors.New("workspace: invalid workspace file")

	// ErrWorkspaceSectionInvalid means a section payload could not be parsed into
	// the expected shape.
	ErrWorkspaceSectionInvalid = errors.New("workspace: invalid section payload")

	// ErrWorkspaceUnknownSection means export requested an unregistered section
	// key, surfaced instead of silently omitting it.
	ErrWorkspaceUnknownSection = errors.New("workspace: unknown section key")
)

// WorkspaceItemError is an item an import would refuse to create, found before the import changes anything.
type WorkspaceItemError struct {
	// Item is the name or pattern of the item.
	Item  string
	Cause error
}

// Error implements the error interface.
func (e *WorkspaceItemError) Error() string {
	return fmt.Sprintf("%q: %v", e.Item, e.Cause)
}

// Unwrap returns why the item is refused.
func (e *WorkspaceItemError) Unwrap() error {
	return e.Cause
}
