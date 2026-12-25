// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protoschema

import (
	"bytes"
	"encoding/json"
	"strings"

	corestrings "github.com/altessa-s/go-atlas-core/text/strings"
)

const (
	previewLines = 20
	previewBytes = 2 * 1024

	// previewInput bounds what is indented: the preview needs only the first lines of it.
	previewInput = 64 * 1024
)

// PreviewJSON is the beginning of decoded JSON, indented, as a JSON string that ends with an ellipsis: cut JSON would not
// parse, and nothing at all would hide that the payload did decode.
func PreviewJSON(raw json.RawMessage) json.RawMessage {
	text := string(raw)
	var indented bytes.Buffer
	if len(raw) <= previewInput && json.Indent(&indented, raw, "", "  ") == nil {
		text = indented.String()
	}
	if lines := strings.SplitN(text, "\n", previewLines+1); len(lines) > previewLines {
		text = strings.Join(lines[:previewLines], "\n")
	}
	preview, err := json.Marshal(corestrings.TruncateBytes(text, previewBytes, "") + "\n…")
	if err != nil {
		return nil
	}
	return preview
}
