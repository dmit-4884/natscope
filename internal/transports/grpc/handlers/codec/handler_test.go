// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package codec

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"

	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	codecpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/proto/v1/codec"
)

// --- Mocks ---

// mockProtoSvc embeds proto.Codec; only codec methods are overridden.
type mockProtoSvc struct {
	protosvc.Codec
	decodeResult *entities.DecodeResult
}

func (m *mockProtoSvc) Decode(_ context.Context, _ entities.CodecRequest) *entities.DecodeResult {
	return m.decodeResult
}

// --- Tests ---

func TestHandler_DecodeMessage(t *testing.T) {
	t.Parallel()

	t.Run("Success", func(t *testing.T) {
		t.Parallel()
		svc := &mockProtoSvc{decodeResult: &entities.DecodeResult{
			Decoded:     []byte(`{"a":1}`),
			MessageType: "test.Msg",
		}}
		handler := New(svc)

		resp, err := handler.DecodeMessage(t.Context(), connect.NewRequest(&codecpb.DecodeMessageRequest{
			Data:        []byte{0x01},
			SourceId:    "src-1",
			MessageType: "test.Msg",
		}))
		require.NoError(t, err)
		require.NotNil(t, resp.Msg.Result)
		assert.Equal(t, "test.Msg", resp.Msg.Result.MessageType)
		assert.Equal(t, `{"a":1}`, resp.Msg.Result.Data)
	})
}
