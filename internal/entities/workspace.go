// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "encoding/json"

// WorkspaceFileVersion is the top-level version of the workspace export format.
const WorkspaceFileVersion = 1

// WorkspaceFileMaxBytes is the size of the largest workspace file an import reads and an export writes. The contract of
// WorkspaceService repeats it.
const WorkspaceFileMaxBytes = 64 << 20

// WorkspaceStrategy selects what an import does with the items the file lacks. Items are matched by name: a matching one
// takes the settings of the file and keeps its secrets and schemas, a new one is added.
type WorkspaceStrategy string

const (
	// WorkspaceStrategyMerge keeps the items the file lacks.
	WorkspaceStrategyMerge WorkspaceStrategy = "merge"
	// WorkspaceStrategyReplace deletes the items the file lacks.
	WorkspaceStrategyReplace WorkspaceStrategy = "replace"
)

// WorkspaceFile is the on-disk shape of an exported workspace; each section
// carries its own sub-version so unknown sections skip with a warning.
type WorkspaceFile struct {
	Version    int                        `json:"version"`
	ExportedAt int64                      `json:"exported_at,omitempty"`
	Sections   map[string]json.RawMessage `json:"sections"`
}

// WorkspaceSectionInfo is a section's self-description for the UI.
type WorkspaceSectionInfo struct {
	Key   string
	Title string
	Count int32
}

// WorkspaceNote is a remark about one item of a section, or about the section when Item is empty.
type WorkspaceNote struct {
	Item string
	Text string
}

// WorkspaceSectionReport is what an import does to one section. Items are named by their name or pattern.
type WorkspaceSectionReport struct {
	Key       string
	Added     []string
	Changed   []string
	Unchanged []string
	Deleted   []string
	// Skipped are the items the import leaves out, with the reason.
	Skipped []WorkspaceNote
	// Warnings are what the user has to know about items that are imported.
	Warnings []WorkspaceNote
	// Problems are why the file cannot be imported as it is.
	Problems []WorkspaceNote
	// Unfinished is what did not work out after everything was saved, such as fetching a Git version. Only an import has it.
	Unfinished []WorkspaceNote
	// Unknown is set for a section this version of natscope does not have.
	Unknown bool
}

// WorkspacePreview is what an import would do.
type WorkspacePreview struct {
	Reports []WorkspaceSectionReport
	// FileSections are the keys of all sections in the file, those that were not asked for included.
	FileSections []string
	// PlanID stands for exactly these reports. An import that names it is refused once it would do something else.
	PlanID string
}

// WorkspaceImport is a request to import a file.
type WorkspaceImport struct {
	Payload []byte
	// Keys are the sections to import; empty for all in the file.
	Keys     []string
	Strategy WorkspaceStrategy
	// PlanID is the preview the user agreed to; empty skips the comparison.
	PlanID string
}
