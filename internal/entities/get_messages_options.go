// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

// GetMessagesOptions holds options for fetching messages.
type GetMessagesOptions struct {
	// StartSeq is the sequence to start from (0 = latest).
	StartSeq uint64

	// StartTime requests the first message at/after this time; resolved to a start
	// sequence. Mutually exclusive with non-zero StartSeq.
	StartTime *time.Time

	// Limit caps returned messages.
	Limit int

	// SubjectFilter filters by subject pattern (wildcards supported).
	SubjectFilter string

	// Direction is the fetch direction (forward, backward).
	Direction string

	// FetchMethod is "direct" (single-message reads) or "consumer" (a short-lived consumer).
	FetchMethod string

	// MaxPayloadBytes caps each preview payload; 0 = unlimited. On cap,
	// Message.Truncated=true and DataSize keeps the original count.
	MaxPayloadBytes int32

	// CutPayloadsOver lets the read cut every payload longer than this to MaxPayloadBytes as soon as it arrives; 0 hands
	// over every payload whole.
	CutPayloadsOver int64
}
