// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils/prototest"
	"github.com/dmit-4884/natscope/internal/services/proto/registry"
)

const decodeProto = `syntax = "proto3";
package shop;
message Order { string id = 1; int64 total = 2; }
`

var orderPayload = []byte{0x0a, 0x02, 'o', '1', 0x10, 99}

func TestDecodeWith(t *testing.T) {
	t.Parallel()
	snap := &registry.Snapshot{SourceID: "src", Schema: prototest.Schema(t, map[string]string{"shop.proto": decodeProto})}
	with := func(tail ...byte) []byte { return append(append([]byte{}, orderPayload...), tail...) }
	grpc, custom := entities.Framing{Kind: entities.FramingGRPC}, entities.Framing{Kind: entities.FramingCustom, Prefix: []byte{0xca, 0xfe}}
	const order = `{"id":"o1","total":"99"}`

	tests := []struct {
		name    string
		data    []byte
		framing entities.Framing
		status  entities.DecodeStatus
		decoded string
		valid   int
		err     string
		issues  int
		suggest entities.FramingKind
	}{
		{name: "complete", data: orderPayload, status: entities.DecodeComplete, decoded: order, valid: 6},
		{name: "empty payload is a message of defaults", status: entities.DecodeComplete, decoded: `{"id":"","total":"0"}`},
		{name: "field of a newer schema", data: with(0x48, 1), status: entities.DecodePartial, decoded: order, valid: 8, issues: 1},
		{name: "cut short", data: with(0x1a, 5, 'a'), status: entities.DecodePartial, decoded: order, valid: 6, err: "The field at byte 6 breaks: unexpected EOF"},
		{name: "nothing decodes", data: []byte{0x0a, 0x10, 'x'}, status: entities.DecodeMismatch, err: "custom framing"},
		{name: "plain text", data: []byte("plain text on a protobuf subject"), status: entities.DecodeMismatch, err: "The payload is plain text and does not decode as shop.Order."},
		{name: "json", data: []byte(`{"id":"o1"}`), status: entities.DecodeMismatch, err: "The payload is JSON and does not decode as shop.Order."},
		{name: "another type", data: []byte{0x48, 1}, status: entities.DecodeMismatch, err: "holds no field that shop.Order declares"},
		{name: "in its framing", data: append([]byte{0, 0, 0, 0, 6}, orderPayload...), framing: grpc, status: entities.DecodeComplete, decoded: order, valid: 11},
		{name: "not in its framing", data: orderPayload, framing: grpc, status: entities.DecodeFailed, err: "Cannot unwrap the grpc framing"},
		{
			name: "cut short in its framing", data: append([]byte{0xca, 0xfe}, with(0x12, 9)...), framing: custom,
			status: entities.DecodePartial, decoded: order, valid: 8, err: "byte 8",
		},
		{
			name: "in an unnamed gRPC frame", data: append([]byte{0, 0, 0, 0, 6}, orderPayload...),
			status: entities.DecodeMismatch, err: "The payload is in gRPC framing: set that framing on the mapping", suggest: entities.FramingGRPC,
		},
		{
			name: "in an unnamed Confluent wrapper, newer schema", data: append([]byte{0, 0, 0, 0, 7, 0}, with(0x48, 1)...),
			status: entities.DecodeMismatch, err: "in Confluent framing", suggest: entities.FramingConfluent,
		},
		{
			// The prefix reads as the tag of a field, so the message would show the id of another one.
			name: "behind an unnamed length prefix", data: []byte{10, 0x0a, 8, 0x0a, 6, 'o', 'r', 'd', '-', '1', '2'},
			status: entities.DecodeMismatch, err: "in varint-delimited framing", suggest: entities.FramingDelimited,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got := decodeWith(snap, tt.data, "shop.Order", tt.framing)
			assert.Equal(t, tt.status, got.Status, got.Error)
			if tt.decoded == "" {
				assert.Nil(t, got.Decoded)
			} else {
				assert.JSONEq(t, tt.decoded, string(got.Decoded))
			}
			assert.Equal(t, tt.valid, got.ValidBytes)
			assert.Equal(t, tt.issues, got.IssueCount)
			assert.Equal(t, tt.suggest, got.Framing.Kind)
			assert.Equal(t, "shop.Order", got.MessageType)
			assert.Equal(t, "src", got.SourceID)
			if tt.err == "" {
				assert.Empty(t, got.Error)
			} else {
				assert.Contains(t, got.Error, tt.err)
			}
		})
	}
}

func TestDecodeWith_MissingType(t *testing.T) {
	t.Parallel()
	snap := &registry.Snapshot{SourceID: "src", Schema: prototest.Schema(t, map[string]string{"shop.proto": decodeProto})}
	got := decodeWith(snap, orderPayload, "shop.Gone", entities.Framing{})
	assert.Equal(t, entities.DecodeFailed, got.Status)
	assert.Contains(t, got.Error, "shop.Gone")
}

func TestDecodeWire_Service(t *testing.T) {
	t.Parallel()
	dump := newBareService().DecodeWire([]byte{0x08, 0x96, 0x01, 0x12})
	require.Len(t, dump.Fields, 1)
	assert.Equal(t, uint64(150), dump.Fields[0].Varint)
	assert.Equal(t, 3, dump.ValidBytes)
	assert.NotEmpty(t, dump.Error)
}
