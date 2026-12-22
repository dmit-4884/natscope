// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mcptransport

import (
	"encoding/json"
)

// Body is a raw payload rendered for an agent: JSON when it parses as an object or array, else UTF-8 text, else base64.
type Body struct {
	JSON   json.RawMessage `json:"json,omitempty" jsonschema:"payload parsed as JSON"`
	Text   string          `json:"text,omitempty" jsonschema:"payload as UTF-8 text"`
	Base64 string          `json:"base64,omitempty" jsonschema:"binary payload, base64-encoded"`
}

// JSONObject is a JSON object argument kept as the agent sent it, so its numbers keep every digit.
type JSONObject json.RawMessage

// MarshalJSON returns the object as it was sent.
func (o JSONObject) MarshalJSON() ([]byte, error) { return json.RawMessage(o).MarshalJSON() }

// UnmarshalJSON keeps a copy of data.
func (o *JSONObject) UnmarshalJSON(data []byte) error {
	return (*json.RawMessage)(o).UnmarshalJSON(data)
}

// ConnectionArg is the `connection` argument shared by the tools that talk to NATS.
type ConnectionArg struct {
	Connection string `json:"connection,omitempty" jsonschema:"saved connection name or id; may be omitted when only one connection is saved"`
}
