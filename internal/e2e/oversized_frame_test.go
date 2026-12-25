// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"bytes"
	"compress/gzip"
	"encoding/binary"
	"testing"

	"connectrpc.com/connect"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	livepb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/live"
	managementpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/management"
	messagespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/messages"
	codecpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/proto/v1/codec"
)

// TestOversizedFrame_IsShownAsItCame checks each way to read a payload: a gRPC frame of a few kilobytes that unpacks to
// more than Natscope decompresses comes with the reason instead of taking the memory of the server.
func TestOversizedFrame_IsShownAsItCame(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := createTestConnection(t, env, "oversized", env.natsURL, nil)
	js := jetStreamFor(t, env.natsURL)

	var packed bytes.Buffer
	zw := gzip.NewWriter(&packed)
	_, err := zw.Write(bytes.Repeat([]byte{0x08, 0x01}, 8<<20))
	require.NoError(t, err)
	require.NoError(t, zw.Close())
	frame := append(binary.BigEndian.AppendUint32([]byte{1}, uint32(packed.Len())), packed.Bytes()...)

	addStream(t, js, "FRAMES", "frames.>")
	_, err = js.Publish(ctx, "frames.new", frame)
	require.NoError(t, err)
	kv, err := js.CreateKeyValue(ctx, jetstream.KeyValueConfig{Bucket: "frames"})
	require.NoError(t, err)
	_, err = kv.Put(ctx, "k", frame)
	require.NoError(t, err)

	const reason = "over 4 MiB unpacked"
	small := int32(16 << 10) // enough for the list to read a frame of this size

	list, err := env.messages.ListMessages(ctx, connect.NewRequest(&messagespb.ListMessagesRequest{ConnectionId: connID, StreamName: "FRAMES", MaxPayloadBytes: &small}))
	require.NoError(t, err)
	require.Len(t, list.Msg.GetMessages(), 1)
	assert.Contains(t, list.Msg.GetMessages()[0].GetDecoding().GetError(), reason, "list")

	one, err := env.messages.GetMessage(ctx, connect.NewRequest(&messagespb.GetMessageRequest{ConnectionId: connID, StreamName: "FRAMES", Sequence: 1}))
	require.NoError(t, err)
	assert.Contains(t, one.Msg.GetMessage().GetDecoding().GetError(), reason, "one message")

	found, err := env.messages.SearchMessages(ctx, connect.NewRequest(&messagespb.SearchMessagesRequest{ConnectionId: connID, StreamName: "FRAMES", MaxPayloadBytes: &small}))
	require.NoError(t, err)
	var inSearch []string
	for found.Receive() {
		for _, m := range found.Msg().GetMatches().GetMessages() {
			inSearch = append(inSearch, m.GetDecoding().GetError())
		}
	}
	require.NoError(t, found.Err())
	require.Len(t, inSearch, 1)
	assert.Contains(t, inSearch[0], reason, "search")

	live := watchLive(t, env, &livepb.SubscribeRequest{
		ConnectionId: connID, Source: &livepb.SubscribeRequest_Stream{Stream: &livepb.LiveStreamSource{Name: "FRAMES"}},
	}, func() { _, _ = js.Publish(ctx, "frames.new", frame) }, func(s *liveSession) bool { return len(s.messages) > 0 })
	assert.Contains(t, live.messages[0].GetDecoding().GetError(), reason, "live")

	entry, err := env.management.GetKVKey(ctx, connect.NewRequest(&managementpb.GetKVKeyRequest{ConnectionId: connID, Bucket: "frames", Key: "k"}))
	require.NoError(t, err)
	assert.Contains(t, entry.Msg.GetEntry().GetDecoded().GetError(), reason, "KV")

	_, err = env.codec.DetectMessageType(ctx, connect.NewRequest(&codecpb.DetectMessageTypeRequest{Data: frame}))
	assert.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	assert.ErrorContains(t, err, reason, "detection")

	type answer struct {
		DecodeError string `json:"decodeError"`
	}
	mcp := mcpSession(t, env)
	assert.Contains(t, callTool[answer](t, mcp, "get_message", map[string]any{"stream": "FRAMES", "seq": 1}).DecodeError, reason, "MCP message")
	assert.Contains(t, callTool[answer](t, mcp, "get_kv_entry", map[string]any{"bucket": "frames", "key": "k"}).DecodeError, reason, "MCP KV")
}
