// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// ConflictKind classifies a clash between two enabled proto sources.
type ConflictKind string

const (
	// ConflictFileContent is one file path with different content.
	ConflictFileContent ConflictKind = "file_content"

	// ConflictSameFile is one file path with the same definitions in both sources.
	ConflictSameFile ConflictKind = "same_file"

	// ConflictSameShape is one type name defined identically twice.
	ConflictSameShape ConflictKind = "same_shape"

	// ConflictDifferentShape is one type name defined two different ways.
	ConflictDifferentShape ConflictKind = "different_shape"
)

// ConflictSeverity tells a harmless duplicate from a real clash.
type ConflictSeverity string

const (
	SeverityInfo  ConflictSeverity = "info"
	SeverityError ConflictSeverity = "error"
)

// SchemaRef points to a file in one revision of a proto source.
type SchemaRef struct {
	SourceID string
	Revision string
	File     string
}

// SchemaConflict is a clash between two enabled proto sources, recomputed on every schema reload.
type SchemaConflict struct {
	Kind     ConflictKind
	Severity ConflictSeverity

	// Symbol is the file path of a file conflict, the fully-qualified type name otherwise.
	Symbol string

	First  SchemaRef
	Second SchemaRef

	Reason string
}

// SchemaConflicts is a slice of SchemaConflict pointers.
type SchemaConflicts []*SchemaConflict

// SchemaStatus is the loaded schema at a glance.
type SchemaStatus struct {
	// MessageTypes counts the message types of every enabled source.
	MessageTypes int
	Conflicts    SchemaConflicts
}
