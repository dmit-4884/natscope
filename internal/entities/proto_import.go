// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// BuiltSchema is the schema made of an upload, not stored yet.
type BuiltSchema struct {
	Descriptor *ProtoDescriptor
	// Files are what was compiled; nil for an uploaded descriptor set.
	Files  *ProtoFileSet
	Result *ProtoCompileResult
}

// ProtoSourceImport is a source an import saves, new or in place of the stored one with its id.
type ProtoSourceImport struct {
	Source *ProtoSource
	// Upload becomes the schema an upload source decodes with; nil leaves the one it has.
	Upload *BuiltSchema
	// Versions are further schemas of the source, which mappings are pinned to.
	Versions []*ProtoDescriptor
	// Ref is the version of a Git or BSR source to fetch once the source is saved; empty for none.
	Ref string
}
