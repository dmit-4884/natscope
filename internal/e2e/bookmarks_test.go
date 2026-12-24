// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	bookmarkspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/bookmarks/v1/bookmarks"
	messagespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/messages"
	publishpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/publish"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

func rawStream(t *testing.T, url, name string, subjects ...string) (jetstream.JetStream, func()) {
	t.Helper()
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	create := func() {
		_, err := js.CreateOrUpdateStream(t.Context(), jetstream.StreamConfig{Name: name, Subjects: subjects})
		require.NoError(t, err)
	}
	create()
	return js, create
}

func readMessage(t *testing.T, env *e2eEnv, connID, stream string, sequence uint64) *natspb.NatsMessage {
	t.Helper()
	resp, err := env.messages.GetMessage(t.Context(), connect.NewRequest(&messagespb.GetMessageRequest{
		ConnectionId: connID, StreamName: stream, Sequence: sequence,
	}))
	require.NoError(t, err)
	return resp.Msg.GetMessage()
}

// TestBookmarks_StayWithTheirMessage bookmarks a message, makes the stream anew and bookmarks the same sequence again.
func TestBookmarks_StayWithTheirMessage(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := createTestConnection(t, env, "bookmarks", env.natsURL, nil)
	js, create := rawStream(t, env.natsURL, "MARKS", "marks.>")
	_, err := js.Publish(ctx, "marks.old", []byte("old"))
	require.NoError(t, err)
	old := readMessage(t, env, connID, "MARKS", 1)

	add := func(m *natspb.NatsMessage, note string) (*connect.Response[bookmarkspb.CreateBookmarkResponse], error) {
		return env.bookmarks.CreateBookmark(ctx, connect.NewRequest(&bookmarkspb.CreateBookmarkRequest{
			ConnectionId: connID, StreamName: "MARKS", Sequence: m.GetSequence(), MessageTime: m.GetTimestamp(), Note: note,
		}))
	}
	first, err := add(old, " look ")
	require.NoError(t, err)
	assert.Equal(t, "marks.old", first.Msg.GetBookmark().GetSubject())
	assert.Equal(t, "look", first.Msg.GetBookmark().GetNote())

	require.NoError(t, js.DeleteStream(ctx, "MARKS"))
	_, err = add(old, "")
	assert.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	create()
	_, err = js.Publish(ctx, "marks.new", []byte("new"))
	require.NoError(t, err)
	_, err = add(old, "")
	require.Error(t, err)
	assert.Equal(t, connect.CodeAborted, connect.CodeOf(err))
	assert.Contains(t, err.Error(), "the stream was made anew")

	second, err := add(readMessage(t, env, connID, "MARKS", 1), "")
	require.NoError(t, err)
	list, err := env.bookmarks.ListBookmarks(ctx, connect.NewRequest(&bookmarkspb.ListBookmarksRequest{ConnectionId: connID}))
	require.NoError(t, err)
	require.Len(t, list.Msg.GetBookmarks(), 2)
	assert.Equal(t, second.Msg.GetBookmark().GetId(), list.Msg.GetBookmarks()[0].GetId())
	assert.True(t, first.Msg.GetBookmark().GetStreamCreatedAt().AsTime().Before(second.Msg.GetBookmark().GetStreamCreatedAt().AsTime()))

	_, err = env.bookmarks.UpdateBookmark(ctx, connect.NewRequest(&bookmarkspb.UpdateBookmarkRequest{
		Id: second.Msg.GetBookmark().GetId(), Note: "checked",
	}))
	require.NoError(t, err)
	for _, want := range []connect.Code{0, connect.CodeNotFound} {
		_, err = env.bookmarks.DeleteBookmark(ctx, connect.NewRequest(&bookmarkspb.DeleteBookmarkRequest{Id: second.Msg.GetBookmark().GetId()}))
		if want == 0 {
			require.NoError(t, err)
			continue
		}
		assert.Equal(t, want, connect.CodeOf(err))
	}
}

// TestPublish_SendsTheStoredBytes sends a payload that is no text, with a header of two values.
func TestPublish_SendsTheStoredBytes(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := createTestConnection(t, env, "raw", env.natsURL, nil)
	js, _ := rawStream(t, env.natsURL, "RAW", "raw.>")

	for i, raw := range [][]byte{{0xff, 0xfe, 0x00, 0x80}, {}} {
		resp, err := env.publish.PublishMessage(ctx, connect.NewRequest(&publishpb.PublishMessageRequest{
			ConnectionId: connID, Subject: "raw.a", Data: `{"id":1}`, Raw: raw,
			Headers: []*natspb.MessageHeader{{Name: "X-Multi", Values: []string{"one", "two"}}},
		}))
		require.NoError(t, err)
		require.Nil(t, resp.Msg.Error)

		stream, err := js.Stream(ctx, "RAW")
		require.NoError(t, err)
		stored, err := stream.GetMsg(ctx, uint64(i+1))
		require.NoError(t, err)
		assert.Equal(t, string(raw), string(stored.Data))
		assert.Equal(t, []string{"one", "two"}, stored.Header.Values("X-Multi"))
	}
}
