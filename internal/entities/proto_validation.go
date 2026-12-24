// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// RepositoryProbe names the Git repository or BSR module to try.
type RepositoryProbe struct {
	SourceType SourceType
	Repository string
	// Token is the access token to try; nil takes the one stored for SourceID.
	Token *string
	// SourceID is the source whose token to use when it belongs to the server of Repository; empty for none.
	SourceID string
}

// RepositoryValidation is the outcome of probing a Git repo for accessibility;
// Error set on failure.
type RepositoryValidation struct {
	Valid bool
	Error *string
}

// LocalPathValidation is the outcome of probing a local proto-source dir; Valid
// requires a dir with ≥1 .proto file.
type LocalPathValidation struct {
	Valid          bool
	ProtoFileCount int
	Error          *string
}
