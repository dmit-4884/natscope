// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package messages

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"math"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/services/nats/clienttest"
)

// TestTruncate_HappyPath verifies DataBase64 truncates on a clean
// boundary and Decoded is dropped (not half-cut JSON) once over cap.
func TestTruncate_HappyPath(t *testing.T) {
	t.Parallel()

	const rawSize = 8 * 1024 // 8 KB raw → 10 KB+ base64
	raw := make([]byte, rawSize)
	for i := range raw {
		raw[i] = byte('A' + (i % 26))
	}
	encoded := base64.StdEncoding.EncodeToString(raw)

	const cap = 1024 // 1 KB
	originalDecoded := strings.Repeat("x", 4096)
	msg := &entities.Message{
		Sequence:   42,
		DataBase64: encoded,
		DataSize:   rawSize,
		Decoding:   &entities.DecodeResult{Decoded: json.RawMessage(originalDecoded), MessageType: "blitz.bus.EmailMessage"},
	}
	truncate(msg, cap)

	if !msg.Truncated {
		t.Fatalf("expected Truncated=true after cap=%d on payload of %d", cap, rawSize)
	}
	if msg.DataSize != rawSize {
		t.Fatalf("DataSize must remain original; got %d want %d", msg.DataSize, rawSize)
	}
	// Truncated base64 must still decode (no half-quartet at the tail).
	decoded, err := base64.StdEncoding.DecodeString(msg.DataBase64)
	if err != nil {
		t.Fatalf("truncated DataBase64 does not decode: %v (len=%d)", err, len(msg.DataBase64))
	}
	if len(decoded) > cap {
		t.Fatalf("decoded prefix too long: %d > cap %d", len(decoded), cap)
	}
	// Decoded becomes a small JSON-string preview ending in "…" — must stay
	// valid JSON for the frontend's parse, and much smaller than the original.
	if msg.Decoding.Decoded == nil {
		t.Fatal("Decoded must be a small preview after truncate, got nil")
	}
	if len(msg.Decoding.Decoded) >= len(originalDecoded) {
		t.Fatalf("Decoded preview must be smaller than original; got %d vs %d", len(msg.Decoding.Decoded), len(originalDecoded))
	}
	var previewStr string
	if err := json.Unmarshal(msg.Decoding.Decoded, &previewStr); err != nil {
		t.Fatalf("Decoded preview must be a JSON string: %v (raw=%q)", err, string(msg.Decoding.Decoded))
	}
	if !strings.HasSuffix(previewStr, "…") {
		t.Fatalf("Decoded preview must end with ellipsis marker, got %q", previewStr)
	}
	// DecodedType is preserved on the entity so the UI can still tell the
	// user "this would decode as blitz.bus.EmailMessage if loaded".
	if msg.Decoding.MessageType != "blitz.bus.EmailMessage" {
		t.Fatalf("DecodedType lost: got %q", msg.Decoding.MessageType)
	}
}

// TestTruncate_NoOpUnderCap proves that messages already smaller
// than the cap are left untouched (no Truncated flag, no field rewrites).
func TestTruncate_NoOpUnderCap(t *testing.T) {
	t.Parallel()

	raw := []byte("short payload")
	encoded := base64.StdEncoding.EncodeToString(raw)
	msg := &entities.Message{
		DataBase64: encoded,
		DataSize:   len(raw),
		Decoding:   &entities.DecodeResult{Decoded: json.RawMessage(`{"ok":true}`)},
	}
	truncate(msg, 1024)

	if msg.Truncated {
		t.Fatal("Truncated must stay false when payload < cap")
	}
	if msg.DataBase64 != encoded {
		t.Fatal("DataBase64 must be unchanged when payload < cap")
	}
	if string(msg.Decoding.Decoded) != `{"ok":true}` {
		t.Fatalf("Decoded must be unchanged when payload < cap; got %q", string(msg.Decoding.Decoded))
	}
}

// TestTruncate_DisabledByZeroCap covers the contract that cap=0
// means "unlimited" — the function must not modify any field.
func TestTruncate_DisabledByZeroCap(t *testing.T) {
	t.Parallel()

	raw := make([]byte, 4096)
	encoded := base64.StdEncoding.EncodeToString(raw)
	msg := &entities.Message{
		DataBase64: encoded,
		DataSize:   len(raw),
	}
	truncate(msg, 0)
	if msg.Truncated {
		t.Fatal("cap=0 must not set Truncated")
	}
	if msg.DataBase64 != encoded {
		t.Fatal("cap=0 must not change DataBase64")
	}
}

// TestTruncate_DataSizeBackfill covers DataSize unset on input,
// backfilled from base64 length so the UI badge keeps making sense.
func TestTruncate_DataSizeBackfill(t *testing.T) {
	t.Parallel()

	raw := make([]byte, 2048)
	encoded := base64.StdEncoding.EncodeToString(raw)
	msg := &entities.Message{
		DataBase64: encoded, // DataSize intentionally 0
	}
	truncate(msg, 256)

	if msg.DataSize == 0 {
		t.Fatal("DataSize should be backfilled from DataBase64 when missing")
	}
	if !msg.Truncated {
		t.Fatal("expected Truncated=true")
	}
}

// TestBase64DecodedLen verifies the helper handles padded and unpadded
// strings the same way the standard decoder would.
func TestBase64DecodedLen(t *testing.T) {
	t.Parallel()

	cases := []struct {
		raw int
	}{
		{0}, {1}, {2}, {3}, {4}, {16}, {1023}, {1024}, {1025},
	}
	for _, c := range cases {
		raw := make([]byte, c.raw)
		got := base64DecodedLen(base64.StdEncoding.EncodeToString(raw))
		if got != c.raw {
			t.Errorf("base64DecodedLen for %d raw bytes = %d", c.raw, got)
		}
	}
}

// TestTruncate_CutsThePreviewBetweenCharacters moves the cut through every byte of a three-byte character.
func TestTruncate_CutsThePreviewBetweenCharacters(t *testing.T) {
	t.Parallel()
	for shift := range 3 {
		text := strings.Repeat("a", shift) + strings.Repeat("\u20ac", 4096)
		for name, decoded := range map[string]string{
			"valid JSON":  `"` + text + `"`,
			"broken JSON": text,
			"long JSON":   `"` + strings.Repeat(text, 10) + `"`,
		} {
			msg := &entities.Message{Decoding: &entities.DecodeResult{Decoded: json.RawMessage(decoded)}}

			truncate(msg, 1024)

			var preview string
			if err := json.Unmarshal(msg.Decoding.Decoded, &preview); err != nil {
				t.Fatalf("%s, shift %d: %v", name, shift, err)
			}
			if strings.ContainsRune(preview, utf8.RuneError) || len(preview) < 2048-utf8.UTFMax {
				t.Errorf("%s, shift %d: the preview of %d bytes ends in %q", name, shift, len(preview), preview[len(preview)-8:])
			}
		}
	}
}

// pageReader answers a list with one message per size and keeps the options it was asked with.
type pageReader struct {
	natsclient.StreamReader
	sizes []int
	opts  entities.GetMessagesOptions
}

func (r *pageReader) GetMessages(_ context.Context, _ string, opts entities.GetMessagesOptions) (*entities.MessagesResponse, error) {
	r.opts = opts
	page := &entities.MessagesResponse{}
	for _, size := range r.sizes {
		page.Messages = append(page.Messages, &entities.Message{DataSize: size})
	}
	return page, nil
}

// sizesCodec keeps the sizes of the messages it decodes.
type sizesCodec struct {
	noCodec
	decoded []int
}

func (c *sizesCodec) DecodeMessages(_ context.Context, messages []*entities.Message, _ bool, _ func(*entities.Message)) {
	for _, message := range messages {
		c.decoded = append(c.decoded, message.DataSize)
	}
}

func TestList_LetsOnlyPayloadsItDoesNotDecodeBeCut(t *testing.T) {
	t.Parallel()
	for name, tt := range map[string]struct {
		maxBytes int32
		cutOver  int64
		decoded  []int
	}{
		"a preview":     {maxBytes: 100, cutOver: 800, decoded: []int{100, 800}},
		"whole bodies":  {maxBytes: 0, cutOver: 0, decoded: []int{100, 800, 801, 1 << 20}},
		"a large limit": {maxBytes: math.MaxInt32, cutOver: math.MaxInt32 * 8, decoded: []int{100, 800, 801, 1 << 20}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			reader, codec := &pageReader{sizes: []int{100, 800, 801, 1 << 20}}, &sizesCodec{}
			_, err := New(clienttest.Always[natsclient.StreamReader](reader), codec, noSettings{}).List(t.Context(), &entities.MessageListRequest{MaxPayloadBytes: &tt.maxBytes})
			require.NoError(t, err)
			assert.Equal(t, tt.cutOver, reader.opts.CutPayloadsOver)
			assert.Equal(t, tt.decoded, codec.decoded)
		})
	}
}

// largeCodec decodes every message to size bytes of JSON and counts the bytes still held when it goes on to the next one.
type largeCodec struct {
	noCodec
	size, held int
}

func (c *largeCodec) DecodeMessages(_ context.Context, messages []*entities.Message, _ bool, done func(*entities.Message)) {
	for _, message := range messages {
		message.Decoding = &entities.DecodeResult{Decoded: json.RawMessage(`"` + strings.Repeat("x", c.size-2) + `"`)}
		if done != nil {
			done(message)
		}
		c.held += len(message.Decoding.Decoded)
	}
}

// TestList_ShowsTheStartOfADecodedFormAsItIs asks for bodies shorter than a preview: the preview is a JSON string that holds
// the start of the decoded form.
func TestList_ShowsTheStartOfADecodedFormAsItIs(t *testing.T) {
	t.Parallel()
	for _, maxBytes := range []int32{100, entities.DefaultMaxPayloadBytesInList} {
		page, err := New(clienttest.Always[natsclient.StreamReader](&pageReader{sizes: []int{10}}), &largeCodec{size: 1 << 20}, noSettings{}).
			List(t.Context(), &entities.MessageListRequest{MaxPayloadBytes: &maxBytes})
		require.NoError(t, err)

		var preview string
		require.NoError(t, json.Unmarshal(page.Messages[0].Decoding.Decoded, &preview))
		assert.True(t, strings.HasPrefix(preview, `"xxx`), "%d bytes: %.20s", maxBytes, preview)
	}
}

func TestList_HoldsNoDecodedFormLongerThanItShows(t *testing.T) {
	t.Parallel()
	codec := &largeCodec{size: 1 << 20}
	page, err := New(clienttest.Always[natsclient.StreamReader](&pageReader{sizes: make([]int, 50)}), codec, noSettings{}).List(t.Context(), &entities.MessageListRequest{})
	require.NoError(t, err)
	assert.Less(t, codec.held, 50*int(entities.DefaultMaxPayloadBytesInList))
	for _, message := range page.Messages {
		assert.True(t, message.Truncated)
		assert.True(t, json.Valid(message.Decoding.Decoded))
	}

	codec = &largeCodec{size: 1 << 20}
	page, err = New(clienttest.Always[natsclient.StreamReader](&pageReader{sizes: []int{1}}), codec, noSettings{}).List(t.Context(), &entities.MessageListRequest{MaxPayloadBytes: new(int32(0))})
	require.NoError(t, err)
	assert.Len(t, page.Messages[0].Decoding.Decoded, 1<<20, "whole bodies come with their whole decoded form")
}
