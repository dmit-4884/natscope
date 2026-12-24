// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package errs

import "errors"

var (
	// ErrProtoSourceNotFound is returned when a proto source cannot be found.
	ErrProtoSourceNotFound = errors.New("proto source: not found")

	// ErrProtoSourceNameAlreadyInUse is returned when source name is already taken.
	ErrProtoSourceNameAlreadyInUse = errors.New("proto source: name already in use")

	// ErrProtoSourceSecretsMissing is returned when the token of a source is not in the secret vault any more.
	ErrProtoSourceSecretsMissing = errors.New("the access token of this source is lost: enter it again in the settings of the source, or remove it")

	// ErrProtoRefNotFound is returned when a tag, branch, label or commit does not exist.
	ErrProtoRefNotFound = errors.New("proto ref: not found")

	// ErrGitRepositoryNotFound is returned when the git server knows no repository at the URL.
	ErrGitRepositoryNotFound = errors.New("the git repository does not exist or is private: check the URL, and set a token if it is private")

	// ErrGitAccessDenied is returned when the git server refuses the credentials, or asks for some.
	ErrGitAccessDenied = errors.New("the git server refused access: set a token that may read the repository")

	// ErrGitRepositoryEmpty is returned when the git repository has no commits.
	ErrGitRepositoryEmpty = errors.New("the git repository is empty: push a commit first")

	// ErrGitUnreachable is returned when no git server answers at the URL.
	ErrGitUnreachable = errors.New("no git server answers at the repository URL: check the URL and the network")

	// ErrProtoFileSetNotFound is returned when no raw files are stored for a revision.
	ErrProtoFileSetNotFound = errors.New("proto file set: not found")

	// ErrProtoDescriptorNotFound is returned when a proto descriptor cannot be found.
	ErrProtoDescriptorNotFound = errors.New("proto descriptor: not found")
)

// RegistryError is a failure a Buf Schema Registry reported; Code is the Connect code, Message is safe to show.
type RegistryError struct {
	Code    string
	Message string
}

// Error implements the error interface.
func (e *RegistryError) Error() string {
	return "buf registry: " + e.Message
}
