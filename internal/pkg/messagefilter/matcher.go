// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package messagefilter tells whether a message meets the conditions of a filter. The search through a stream and the
// live view share it, so a filter selects the same messages in both.
package messagefilter

import (
	"encoding/json"
	"slices"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// Matcher checks messages against a filter.
type Matcher struct {
	text        *textQuery // nil without a text condition
	headerName  string
	headerValue string
}

// New prepares filter; an invalid expression is an *errs.NATSValidationError.
func New(filter entities.MessageFilter) (*Matcher, error) {
	name := strings.TrimSpace(filter.HeaderName)
	if name == "" && filter.HeaderValue != "" {
		return nil, &errs.NATSValidationError{Description: "a header value needs a header name"}
	}
	text, err := newTextQuery(filter.Text, filter.Regex)
	if err != nil {
		return nil, err
	}
	return &Matcher{text: text, headerName: name, headerValue: filter.HeaderValue}, nil
}

// Headers checks the header condition, which needs no payload.
func (m *Matcher) Headers(headers map[string][]string) bool {
	if m.headerName == "" {
		return true
	}
	for name, values := range headers {
		if !strings.EqualFold(name, m.headerName) {
			continue
		}
		if m.headerValue == "" || slices.Contains(values, m.headerValue) || strings.Join(values, ", ") == m.headerValue {
			return true
		}
	}
	return false
}

// ReadsPayload reports whether Payload can refuse a message.
func (m *Matcher) ReadsPayload() bool { return m.text != nil }

// Payload checks the text condition, calling decoded only when the stored payload does not match.
func (m *Matcher) Payload(data []byte, contentType entities.ContentType, decoded func() json.RawMessage) bool {
	return m.text == nil || m.text.match(data, contentType, decoded)
}
