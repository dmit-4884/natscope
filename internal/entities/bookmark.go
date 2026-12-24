// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

// Bookmark marks a message of a stream so that it is found again.
type Bookmark struct {
	BaseEntity

	ConnectionID string
	StreamName   string
	// StreamCreatedAt tells the stream from one made anew under the same name.
	StreamCreatedAt time.Time
	Sequence        uint64
	Subject         string
	// MessageTime is when the stream stored the message, in milliseconds.
	MessageTime time.Time
	Note        string
}

// BookmarkCreate is the message to bookmark, as the user sees it.
type BookmarkCreate struct {
	ConnectionID string
	StreamName   string
	Sequence     uint64
	MessageTime  time.Time
	Note         string `normalize:"trim"`
}
