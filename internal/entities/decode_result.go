// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "encoding/json"

// DecodeStatus says how much of a payload its decoded form tells.
type DecodeStatus string

const (
	// DecodeComplete means Decoded tells everything the payload holds.
	DecodeComplete DecodeStatus = "complete"
	// DecodePartial means Decoded lacks something: ValidBytes and Issues say what.
	DecodePartial DecodeStatus = "partial"
	// DecodeMismatch means the payload is not of the message type; there is no Decoded.
	DecodeMismatch DecodeStatus = "mismatch"
	// DecodeFailed means there was nothing to decode with: no schema, no such type or another framing.
	DecodeFailed DecodeStatus = "failed"
)

// DecodeResult is what came of reading a payload as a protobuf message.
type DecodeResult struct {
	Status      DecodeStatus
	Decoded     json.RawMessage
	MessageType string
	SourceID    string
	// Auto marks a type found by detection rather than a mapping.
	Auto bool
	// MappingPattern is the subject pattern of the mapping that gave MessageType, empty when no mapping did.
	MappingPattern string
	// Error says why there is no Decoded, or why the bytes from ValidBytes on are not in it.
	Error string
	// ValidBytes is where in the payload reading stopped; the payload size when it did not. It is 0 for a compressed
	// message that breaks, whose bytes are not those of the payload.
	ValidBytes int
	// Issues are the first MaxDecodeIssues of IssueCount.
	Issues     []DecodeIssue
	IssueCount int
	// Framing is the wrapper of the payload: the detected one of an Auto type, else the one the mapping should name.
	Framing Framing
}

// MaxDecodeIssues bounds the issues listed with one payload.
const MaxDecodeIssues = 50

// DecodeIssueKind is a way a value of a payload can be missing from its decoded form.
type DecodeIssueKind string

const (
	// IssueUnknownField is a field the schema does not declare.
	IssueUnknownField DecodeIssueKind = "unknown_field"
	// IssueWrongType is a field the schema declares with another type.
	IssueWrongType DecodeIssueKind = "wrong_type"
	// IssueInvalidValue is a value that breaks the rules of its type.
	IssueInvalidValue DecodeIssueKind = "invalid_value"
	// IssueUnresolvedAny is a google.protobuf.Any shown as base64: the schemas lack its type, or it is nested too deep.
	IssueUnresolvedAny DecodeIssueKind = "unresolved_any"
)

// DecodeIssue is one value the decoded form does not tell the way its producer meant it.
type DecodeIssue struct {
	Kind DecodeIssueKind
	// Path is the field, such as items[0].price; for an unknown field it is the message holding it, empty at the top.
	Path string
	// Number, WireType and Size describe a field that was not read; Size counts its bytes with the tag.
	Number   int32
	WireType WireType
	Size     int
	// Detail tells the problem in words.
	Detail string
}

// TypeCandidate is a message type a payload decodes as; Score runs from 0 to 100.
type TypeCandidate struct {
	SourceID       string
	SourceRevision string
	MessageType    string
	// Framing is the wrapper found around the message.
	Framing      Framing
	Score        int
	UnknownBytes int
	Decoded      json.RawMessage
}
