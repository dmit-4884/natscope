// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// ProtoDescriptor is the compiled FileDescriptorSet of a source at one revision.
type ProtoDescriptor struct {
	SourceID      string
	Revision      string
	DescriptorSet []byte
	// Fingerprint is the SHA-256 of DescriptorSet.
	Fingerprint  string
	MessageTypes []string
	TargetFiles  []string
	CompiledAt   int64
	// CompileSettings records the import roots and exclude prefixes the schema compiled with.
	CompileSettings string
	// FilesDigest is the SHA-256 of the local files the schema compiled from; empty for other source types.
	FilesDigest string
}
