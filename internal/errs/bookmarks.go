// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package errs

import "errors"

var (
	// ErrBookmarkNotFound is returned when a bookmark cannot be found.
	ErrBookmarkNotFound = errors.New("bookmark: not found")

	// ErrBookmarkOtherMessage is returned when the stream holds another message under the sequence to bookmark.
	ErrBookmarkOtherMessage = errors.New("bookmark: another message has this sequence now")
)
