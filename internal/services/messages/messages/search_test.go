// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package messages

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func payloadMessage(payload string, headers map[string][]string) *entities.Message {
	return &entities.Message{
		DataBase64: base64.StdEncoding.EncodeToString([]byte(payload)), ContentType: entities.DetectContentType([]byte(payload)), Headers: headers,
	}
}

func headerMessage(values map[string][]string) *entities.Message {
	return &entities.Message{Headers: values}
}

// accepts checks a message against the conditions of req; decoded is the JSON its payload decodes to, empty for none.
func accepts(t *testing.T, req entities.MessageSearchRequest, msg *entities.Message, decoded string) bool {
	t.Helper()
	m, err := newSearchMatcher(&req)
	require.NoError(t, err)
	run := &searchRun{ctx: t.Context(), matcher: m, decoder: fixedDecoder(decoded)}
	return run.accept(msg)
}

type fixedDecoder string

func (d fixedDecoder) Decode(context.Context, string, []byte) *entities.DecodeResult {
	if d == "" {
		return nil
	}
	return &entities.DecodeResult{Decoded: json.RawMessage(d)}
}

func TestSearchMatcher(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		req  entities.MessageSearchRequest
		msg  *entities.Message
		want bool
	}{
		{name: "text ignores case", req: entities.MessageSearchRequest{Text: "NEEDLE"}, msg: payloadMessage(`{"note":"a needle"}`, nil), want: true},
		{name: "text missing", req: entities.MessageSearchRequest{Text: "needle"}, msg: payloadMessage(`{"note":"hay"}`, nil)},
		{name: "regex matches as written", req: entities.MessageSearchRequest{Text: `order-\d{3}`, Regex: true}, msg: payloadMessage(`order-123`, nil), want: true},
		{name: "regex keeps case", req: entities.MessageSearchRequest{Text: `Order`, Regex: true}, msg: payloadMessage(`order`, nil)},
		{name: "header name ignores case", req: entities.MessageSearchRequest{HeaderName: "x-trace"}, msg: payloadMessage("", map[string][]string{"X-Trace": {"abc"}}), want: true},
		{name: "header value must match", req: entities.MessageSearchRequest{HeaderName: "X-Trace", HeaderValue: "abc"}, msg: payloadMessage("", map[string][]string{"X-Trace": {"abd"}})},
		{name: "header value matches one of several", req: entities.MessageSearchRequest{HeaderName: "X-Tag", HeaderValue: "b"}, msg: headerMessage(map[string][]string{"X-Tag": {"a", "b"}}), want: true},
		{name: "header value is not a part of one value", req: entities.MessageSearchRequest{HeaderName: "X-Tag", HeaderValue: "b"}, msg: headerMessage(map[string][]string{"X-Tag": {"a, b"}})},
		{name: "header values match as shown together", req: entities.MessageSearchRequest{HeaderName: "X-Tag", HeaderValue: "a, b"}, msg: headerMessage(map[string][]string{"X-Tag": {"a", "b"}}), want: true},
		{name: "header value with a comma matches whole", req: entities.MessageSearchRequest{HeaderName: "X-Tag", HeaderValue: "a, b"}, msg: headerMessage(map[string][]string{"X-Tag": {"a, b"}}), want: true},
		{name: "missing header", req: entities.MessageSearchRequest{HeaderName: "X-Trace"}, msg: payloadMessage("", nil)},
		{name: "every condition must hold", req: entities.MessageSearchRequest{Text: "needle", HeaderName: "X-Trace"}, msg: payloadMessage("needle", nil)},
		{name: "no condition matches all", req: entities.MessageSearchRequest{}, msg: payloadMessage("anything", nil), want: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, accepts(t, tt.req, tt.msg, ""))
		})
	}
}

// What the page shows and copies is found, whatever the whitespace, escapes and quotes of the stored payload.
func TestSearchFindsWhatThePageShows(t *testing.T) {
	t.Parallel()
	const stored = `{"id":"ord-1","big":9007199254740993,"items":[{"sku":"A, B"}],"city":"\u041f\u0435\u0440\u043c\u044c","path":"a\/b","quote":"say \"hi\"","smile":"\ud83d\ude00"}`
	tests := []struct {
		name  string
		text  string
		regex bool
		want  bool
	}{
		{name: "as stored", text: `"big":9007199254740993`, want: true},
		{name: "as Copy JSON gives it", text: `"big": 9007199254740993`, want: true},
		{name: "as the tree shows it", text: `big : 9007199254740993`, want: true},
		{name: "name and value without quotes", text: `id: ord-1`, want: true},
		{name: "over two fields", text: `"id": "ord-1", "big": 9007`, want: true},
		{name: "over lines", text: "\"items\": [\n    {\n      \"sku\": \"A, B\"", want: true},
		{name: "comma inside a value", text: `a,b`, want: true},
		{name: "escaped letters", text: `пермь`, want: true},
		{name: "escaped pair", text: "\U0001F600", want: true},
		{name: "escaped slash", text: `a/b`, want: true},
		{name: "quotes inside a value", text: `say "hi"`, want: true},
		{name: "another value", text: `"id": "ord-2"`},
		{name: "a space that means something", text: `ord -1`},
		{name: "regex as stored", text: `"big":\d+`, regex: true, want: true},
		{name: "regex as copied", text: `"big": \d+,\n  "items"`, regex: true, want: true},
		{name: "regex that matches neither", text: `"big":  \d+`, regex: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			req := entities.MessageSearchRequest{Text: tt.text, Regex: tt.regex}
			assert.Equal(t, tt.want, accepts(t, req, payloadMessage(stored, nil), ""), "JSON payload")
			assert.Equal(t, tt.want, accepts(t, req, payloadMessage("\x08\x2a", nil), stored), "decoded payload")
		})
	}
}

func TestSearchMatcherRejectsBadRegex(t *testing.T) {
	t.Parallel()
	_, err := newSearchMatcher(&entities.MessageSearchRequest{Text: "order-(", Regex: true})
	var validation *errs.NATSValidationError
	require.True(t, errors.As(err, &validation))
	assert.Contains(t, validation.Error(), "regular expression")
}

func TestSearchMatcherDecodesProtobufThatLooksLikeText(t *testing.T) {
	t.Parallel()
	msg := payloadMessage("\n$0b5f1b9e-7a64-4f4a-9a43-4d1b2a8c1f00", nil)
	msg.ContentType = entities.ContentTypeText
	assert.True(t, accepts(t, entities.MessageSearchRequest{Text: `"id"`}, msg, `{"id":"0b5f1b9e"}`))
}

func TestSearchMatcherRejectsAValueWithoutAHeaderName(t *testing.T) {
	t.Parallel()
	_, err := newSearchMatcher(&entities.MessageSearchRequest{HeaderName: "   ", HeaderValue: "abc"})
	var validation *errs.NATSValidationError
	require.True(t, errors.As(err, &validation))
}

func TestSearchMatcherRejectsAnInvalidSubjectFilter(t *testing.T) {
	t.Parallel()
	for _, filter := range []string{"edge..hit", "edge.>.hit", "orders. created"} {
		_, err := newSearchMatcher(&entities.MessageSearchRequest{SubjectFilter: filter})
		var validation *errs.NATSValidationError
		require.True(t, errors.As(err, &validation), "filter %q", filter)
	}
	_, err := newSearchMatcher(&entities.MessageSearchRequest{SubjectFilter: "orders.*.created"})
	require.NoError(t, err)
}
