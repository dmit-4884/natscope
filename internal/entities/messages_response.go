// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// MessagesResponse is a page of messages fetched from a stream.
type MessagesResponse struct {
	// Messages is the list of messages.
	Messages []*Message

	// HasMore indicates if there are more messages available.
	HasMore bool

	// NextSeq is the next sequence number for pagination.
	NextSeq uint64

	// FirstSeq and NumDeleted are the state of the stream the page was read in. A forward page asked from a sequence below
	// FirstSeq lacks the messages between the two because they left the stream.
	FirstSeq   uint64
	NumDeleted int
}
