// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package workspace defines the section-registry contract for export/import;
// the Service iterates the registry and never imports domains directly.
package workspace

import (
	"context"
	"encoding/json"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Section is one exportable/importable slice of a workspace; implementations
// exclude secrets from Export by design.
type Section interface {
	// Key is the stable unique identifier (e.g. "mappings").
	Key() string

	// Describe returns the title + current item count for the UI.
	Describe(ctx context.Context) (entities.WorkspaceSectionInfo, error)

	// Export serializes this section to a self-versioned, secret-free JSON
	// payload.
	Export(ctx context.Context) (json.RawMessage, error)

	// Plan works out what an import of in does, without changing anything. What the file does wrong goes into the report;
	// an error means that natscope could not tell.
	Plan(ctx context.Context, in SectionImport) (Plan, error)
}

// SectionImport is the part of an import that concerns one section.
type SectionImport struct {
	Payload  json.RawMessage
	Strategy entities.WorkspaceStrategy
	// Sources are the proto sources as this import leaves them; nil when it does not touch them.
	Sources []Source
}

// Source is a proto source as far as the mappings to it are concerned.
type Source struct {
	ID   string
	Name string
	// Fingerprints are the schemas a mapping can be pinned to.
	Fingerprints []string
}

// Plan is what an import does to one section.
type Plan struct {
	Report entities.WorkspaceSectionReport
	// Basis names the version of every stored entry the import changes or deletes. Another basis means that somebody
	// edited one of them, whatever the report says.
	Basis []string
	// Apply saves the changes in the transaction on ctx, which all sections share, and nothing else. It returns what is to
	// run after the commit, nil for nothing; that returns what did not work out.
	Apply func(ctx context.Context) (Finish, error)
	// Sources are the proto sources as this plan leaves them; only the section that holds them sets it.
	Sources []Source
}

// Finish makes saved changes take effect.
type Finish func(ctx context.Context) []entities.WorkspaceNote

// Transactor runs fn in a transaction that everything fn saves joins through its context.
type Transactor interface {
	WithTransaction(ctx context.Context, fn func(ctx context.Context) error) error
}

// Rules checks new entities the way the API checks its requests, so a file cannot bring in what a request may not.
type Rules interface {
	Connection(in *entities.SavedConnectionCreate) error
	Source(in *entities.ProtoSourceCreate) error
	Mapping(in *entities.SubjectMappingCreate) error
	Template(in *entities.MessageTemplateCreate) error
	Settings(in *entities.UserSettingsUpdate) error
}

// Service is the domain-agnostic coordinator over registered sections.
type Service interface {
	// ListSections returns every registered section's self-description.
	ListSections(ctx context.Context) ([]entities.WorkspaceSectionInfo, error)

	// Export builds a workspace file from the given keys (empty = all).
	Export(ctx context.Context, keys []string) ([]byte, error)

	// Validate tells what Import would do, without changing anything.
	Validate(ctx context.Context, in entities.WorkspaceImport) (*entities.WorkspacePreview, error)

	// Import applies the file: everything it names is saved, or nothing when an error comes back.
	Import(ctx context.Context, in entities.WorkspaceImport) ([]entities.WorkspaceSectionReport, error)
}
