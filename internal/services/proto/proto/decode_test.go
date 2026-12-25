// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema/prototest"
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

// gzipFrame is a compressed gRPC frame around message.
func gzipFrame(t *testing.T, message []byte) []byte {
	t.Helper()
	var packed bytes.Buffer
	zw := gzip.NewWriter(&packed)
	_, err := zw.Write(message)
	require.NoError(t, err)
	require.NoError(t, zw.Close())
	return append(binary.BigEndian.AppendUint32([]byte{1}, uint32(packed.Len())), packed.Bytes()...)
}

// A few kilobytes on the wire can unpack to any size, and reading a message costs many times its bytes.
func TestDecoder_ShowsAnOversizedFrameAsItCame(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"batch.proto": `syntax = "proto3";
package batch;
message Batch { repeated int64 ids = 1; }
`})
	_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	mapping := func(pattern string, kind entities.FramingKind) *entities.SubjectMapping {
		return &entities.SubjectMapping{Pattern: pattern, MessageType: "batch.Batch", SourceID: src.Id, Framing: entities.Framing{Kind: kind}}
	}
	env.svc.mappingsService = &fakeMappings{resolver: natssubject.NewMappingResolver(entities.SubjectMappings{
		mapping("framed", entities.FramingGRPC), mapping("bare", entities.FramingNone),
	})}
	ids := bytes.Repeat([]byte{0x08, 0x01}, 2<<20) // 4 MiB
	fits, over := gzipFrame(t, ids), gzipFrame(t, append(ids, 0x08, 0x01))
	decode := env.svc.NewDecoder(t.Context(), true).Decode

	for _, subject := range []string{"framed", "bare", "unmapped"} {
		got := decode(t.Context(), subject, over)
		require.NotNil(t, got, subject)
		assert.Equal(t, entities.DecodeFailed, got.Status, subject)
		assert.Contains(t, got.Error, "over 4 MiB unpacked", subject)
		assert.Nil(t, got.Decoded, subject)
	}
	_, err = env.svc.DetectTypes(t.Context(), over, "", 5)
	require.ErrorContains(t, err, "over 4 MiB unpacked")

	for _, subject := range []string{"framed", "unmapped"} {
		got := decode(t.Context(), subject, fits)
		require.NotNil(t, got, subject)
		assert.Equal(t, entities.DecodeComplete, got.Status, got.Error)
		assert.Len(t, got.Decoded, len(`{"ids":[]}`)+len(`"1",`)*(2<<20)-1, subject)
	}
	assert.Contains(t, decode(t.Context(), "bare", fits).Error, "set that framing on the mapping")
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
