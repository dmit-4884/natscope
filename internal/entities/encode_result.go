// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// EncodeResult is the result of encoding a JSON message to protobuf.
type EncodeResult struct {
	Data  []byte
	Error string
}
