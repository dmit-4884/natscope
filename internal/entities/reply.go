// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

// Reply is the first message received in answer to a core NATS request.
type Reply struct {
	// Subject is the reply inbox the message was delivered on.
	Subject string

	// Data is the reply payload.
	Data []byte

	// Headers carries the responder's headers with all of their values; nil when it sent none.
	Headers map[string][]string

	// Duration is the time from sending the request to receiving the reply.
	Duration time.Duration

	// StoredIn is the stream that collects the subject and stored the request; empty for none.
	StoredIn string

	// IsReceipt is true when no service answered and this is only the receipt of that stream.
	IsReceipt bool
}
