// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package messagefilter

import (
	"bytes"
	"encoding/json"
	"encoding/json/jsontext"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf16"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// jsonPunctuation is what JSON allows whitespace around.
const jsonPunctuation = ":,{}[]"

// textQuery looks for a text in payloads the way the page shows and copies them.
type textQuery struct {
	re *regexp.Regexp
	// texts are in lower case: the text itself and, when it differs, the way a JSON string holds it. With punctuation in
	// them, both sides are compared without the whitespace around it, because the same JSON is stored on one line and
	// shown on many.
	texts       []string
	punctuation bool
	// bare drops the quotes of the payload too: the tree shows names and values without them.
	bare bool
}

func newTextQuery(text string, regex bool) (*textQuery, error) {
	if text == "" {
		return nil, nil //nolint:nilnil // no text, no condition
	}
	if regex {
		re, err := regexp.Compile(text)
		if err != nil {
			return nil, &errs.NATSValidationError{Description: fmt.Sprintf("invalid regular expression: %v", err), Cause: err}
		}
		return &textQuery{re: re}, nil
	}
	q := &textQuery{punctuation: strings.ContainsAny(text, jsonPunctuation), bare: !strings.Contains(text, `"`)}
	text = strings.ToLower(text)
	if q.punctuation {
		text = tighten(strings.TrimSpace(text), false)
	}
	q.texts = []string{text}
	if quoted, err := jsontext.AppendQuote(nil, text); err == nil && len(quoted) > len(text)+len(`""`) {
		q.texts = append(q.texts, string(quoted[1:len(quoted)-1]))
	}
	return q, nil
}

// match checks the stored payload, and the decoded one when the stored payload does not match.
func (q *textQuery) match(data []byte, contentType entities.ContentType, decoded func() json.RawMessage) bool {
	return q.matchForms(data, contentType == entities.ContentTypeJSON) || q.matchForms(decoded(), true)
}

func (q *textQuery) matchForms(data []byte, isJSON bool) bool {
	text := string(data)
	if text == "" {
		return false
	}
	if q.matchText(text) {
		return true
	}
	if !isJSON {
		return false
	}
	if shown := unescape(text); shown != text {
		if q.matchText(shown) {
			return true
		}
		text = shown
	}
	if q.re == nil {
		return false
	}
	// A regular expression is matched as written, so it also gets the text that Copy JSON gives.
	var copied bytes.Buffer
	return json.Indent(&copied, []byte(text), "", "  ") == nil && q.re.Match(copied.Bytes())
}

func (q *textQuery) matchText(s string) bool {
	if q.re != nil {
		return q.re.MatchString(s)
	}
	s = strings.ToLower(s)
	if !q.punctuation {
		return q.contains(s)
	}
	return q.contains(tighten(s, false)) || (q.bare && q.contains(tighten(s, true)))
}

func (q *textQuery) contains(s string) bool {
	return slices.ContainsFunc(q.texts, func(text string) bool { return strings.Contains(s, text) })
}

// tighten drops the whitespace around JSON punctuation, and the quotes when bare is set.
func tighten(s string, bare bool) string {
	out := make([]byte, 0, len(s))
	pending := 0 // where the whitespace at the end of out starts
	for i := range len(s) {
		switch c := s[i]; {
		case c == '"' && bare:
			continue
		case c == ' ' || c == '\t' || c == '\n' || c == '\r':
			if len(out) > 0 && strings.IndexByte(jsonPunctuation, out[len(out)-1]) >= 0 {
				continue
			}
			out = append(out, c)
			continue
		case strings.IndexByte(jsonPunctuation, c) >= 0:
			out = append(out[:pending], c)
		default:
			out = append(out, c)
		}
		pending = len(out)
	}
	return string(out)
}

// unescape writes the characters that JSON text spells as \uXXXX or \/, as the page shows them. Quotes, backslashes and
// control characters stay escaped.
func unescape(s string) string {
	if !strings.Contains(s, `\u`) && !strings.Contains(s, `\/`) {
		return s
	}
	var out strings.Builder
	for i := 0; i < len(s); {
		if s[i] != '\\' || i+1 == len(s) {
			out.WriteByte(s[i])
			i++
			continue
		}
		switch s[i+1] {
		case '/':
			out.WriteByte('/')
			i += 2
		case 'u':
			r, n := escapedRune(s[i:])
			if n == 0 || r < ' ' || r == '"' || r == '\\' {
				out.WriteString(s[i : i+2])
				i += 2
				continue
			}
			out.WriteRune(r)
			i += n
		default:
			out.WriteString(s[i : i+2])
			i += 2
		}
	}
	return out.String()
}

// escapedRune reads the \uXXXX at the start of s, or the pair of them that makes one character; n is 0 when it is neither.
func escapedRune(s string) (r rune, n int) {
	const size = len(`\u0000`)
	unit := func(s string) (rune, bool) {
		if len(s) < size || s[0] != '\\' || s[1] != 'u' {
			return 0, false
		}
		v, err := strconv.ParseUint(s[2:size], 16, 16)
		return rune(v), err == nil
	}
	first, ok := unit(s)
	if !ok {
		return 0, 0
	}
	if !utf16.IsSurrogate(first) {
		return first, size
	}
	second, ok := unit(s[size:])
	if !ok || utf16.DecodeRune(first, second) == '\uFFFD' {
		return 0, 0
	}
	return utf16.DecodeRune(first, second), size + size
}
