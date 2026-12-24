// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mcptransport

import (
	"encoding/json"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Decoding is the Protobuf side of a payload in the answers of the tools that read payloads.
type Decoding struct {
	DecodedType      string          `json:"decodedType,omitempty" jsonschema:"Protobuf message type the payload was read as"`
	DecodedAuto      bool            `json:"decodedAuto,omitempty" jsonschema:"no mapping matched the subject; natscope detected decodedType"`
	DecodeStatus     string          `json:"decodeStatus,omitempty" jsonschema:"complete, partial (see decodeError and decodeIssues), mismatch or failed"`
	Decoded          json.RawMessage `json:"decoded,omitempty" jsonschema:"payload decoded from Protobuf to JSON"`
	DecodeError      string          `json:"decodeError,omitempty"`
	DecodeIssues     []DecodeIssue   `json:"decodeIssues,omitempty" jsonschema:"values that decoded does not tell the way the producer meant them"`
	DecodeIssueCount int             `json:"decodeIssueCount,omitempty" jsonschema:"all of the issues, when decodeIssues lists only the first"`
}

// DecodeIssue is one value missing from the decoded form of a payload.
type DecodeIssue struct {
	Kind     string `json:"kind" jsonschema:"unknown_field, wrong_type, invalid_value or unresolved_any"`
	Path     string `json:"path,omitempty" jsonschema:"the field; for unknown_field the message holding it, empty for the top level"`
	Number   int32  `json:"number,omitempty"`
	WireType string `json:"wireType,omitempty"`
	Size     int    `json:"size,omitempty"`
	Detail   string `json:"detail,omitempty"`
}

// NewDecoding renders a decode result; nil means nothing applied to the payload.
func NewDecoding(r *entities.DecodeResult) Decoding {
	if r == nil {
		return Decoding{}
	}
	d := Decoding{
		DecodedType:  r.MessageType,
		DecodedAuto:  r.Auto,
		DecodeStatus: string(r.Status),
		Decoded:      r.Decoded,
		DecodeError:  r.Error,
		DecodeIssues: NewDecodeIssues(r.Issues),
	}
	if r.IssueCount > len(r.Issues) {
		d.DecodeIssueCount = r.IssueCount
	}
	return d
}

// NewDecodeIssues renders the issues of a decode result.
func NewDecodeIssues(issues []entities.DecodeIssue) []DecodeIssue {
	return slices.To(issues, func(i entities.DecodeIssue) DecodeIssue { return *convert.Convert(&i, &DecodeIssue{}) })
}

// Complete reports whether Decoded stands for the whole payload, so the raw bytes add nothing.
func (d Decoding) Complete() bool {
	return d.DecodeStatus == string(entities.DecodeComplete)
}
