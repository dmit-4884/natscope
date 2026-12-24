// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package errs

import (
	"errors"
	"fmt"
	"strings"
)

// ErrWorkspaceUnknownSection means a request names a section natscope does not have.
var ErrWorkspaceUnknownSection = errors.New("workspace: unknown section key")

// ErrWorkspacePlanChanged means that an import would do something else than the preview the user agreed to.
var ErrWorkspacePlanChanged = errors.New("workspace: the plan changed")

// WorkspaceFileError tells a user why a workspace file cannot be read or written.
type WorkspaceFileError struct {
	Reason string
}

// Error implements the error interface.
func (e *WorkspaceFileError) Error() string { return e.Reason }

// WorkspaceProblemsError refuses an import of a file with items natscope cannot accept.
type WorkspaceProblemsError struct {
	// Problems are the refused items, each with the reason.
	Problems []string
}

// Error implements the error interface.
func (e *WorkspaceProblemsError) Error() string {
	const shown = 3
	text := strings.Join(e.Problems[:min(len(e.Problems), shown)], "; ")
	if more := len(e.Problems) - shown; more > 0 {
		text += fmt.Sprintf(" and %d more", more)
	}
	return "nothing was imported, the file has entries natscope cannot accept: " + text
}
