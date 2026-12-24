// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"testing"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
)

// A reader that asks for the page after the one it has sees that the messages between left the stream.
func TestGetMessages_TellsWhereTheStreamStartsNow(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	defer nc.Close()
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	stream, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	for range 20 {
		_, err = js.Publish(t.Context(), "s.a", []byte("x"))
		require.NoError(t, err)
	}
	c := dialClient(t, url)

	for _, method := range []string{fetchMethodConsumer, "direct"} {
		page := func(from uint64) *entities.MessagesResponse {
			resp, err := c.GetMessages(t.Context(), "S", entities.GetMessagesOptions{StartSeq: from, Limit: 5, Direction: "forward", FetchMethod: method})
			require.NoError(t, err)
			return resp
		}
		if method == fetchMethodConsumer {
			assert.Equal(t, uint64(1), page(1).FirstSeq)
			require.NoError(t, stream.DeleteMsg(t.Context(), 12))
			require.NoError(t, stream.Purge(t.Context(), jetstream.WithPurgeSequence(10)))
		}
		got := page(6)
		assert.Equal(t, uint64(10), got.FirstSeq, method)
		assert.Equal(t, 1, got.NumDeleted, method)
		assert.Equal(t, uint64(10), got.Messages[0].Sequence, method)
	}
}
