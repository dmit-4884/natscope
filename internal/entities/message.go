// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

// Message is a decoded NATS JetStream message with its metadata.
type Message struct {
	// Sequence is the stream sequence number.
	Sequence uint64

	// Subject is the message subject.
	Subject string

	// Timestamp is when the message was published.
	Timestamp time.Time

	// DataBase64 is the message data encoded as base64.
	DataBase64 string

	// DataSize is the size of the message data in bytes.
	DataSize int

	// ContentType is the detected content type (json, text, binary).
	ContentType ContentType

	// Headers are the values of each message header.
	Headers map[string][]string

	// Decoding is the payload read as a protobuf message; nil without a mapping or a detected type.
	Decoding *DecodeResult

	// Truncated means DataBase64 or the decoded form were capped for preview; DataSize keeps
	// the original size, full data via Get(sequence).
	Truncated bool
}
