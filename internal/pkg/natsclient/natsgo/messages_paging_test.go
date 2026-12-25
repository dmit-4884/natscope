// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"testing"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
)

// numberedStream creates stream S over s.> holding count messages on s.a; publish adds more.
func numberedStream(t *testing.T, count int) (c *Client, stream jetstream.Stream, publish func(n int)) {
	t.Helper()
	_, url := jetStreamServer(t)
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	stream, err = js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	publish = func(n int) {
		for range n {
			_, err := js.Publish(t.Context(), "s.a", nil)
			require.NoError(t, err)
		}
	}
	publish(count)
	return dialClient(t, url), stream, publish
}

func TestGetMessages_ABackwardStartPastTheEndReadsTheNewestPage(t *testing.T) {
	t.Parallel()
	c, _, _ := numberedStream(t, 10)

	for _, method := range []string{"direct", fetchMethodConsumer} {
		for _, filter := range []string{"", "s.a", "s.*"} {
			resp, err := c.GetMessages(t.Context(), "S", entities.GetMessagesOptions{
				SubjectFilter: filter, StartSeq: 100_000, Limit: 3, Direction: entities.DirectionBackward, FetchMethod: method,
			})
			require.NoError(t, err)
			assert.Equal(t, []uint64{10, 9, 8}, browseSeqs(resp), "%s %q", method, filter)
			assert.True(t, resp.HasMore, "%s %q", method, filter)
			assert.Equal(t, uint64(7), resp.NextSeq, "%s %q", method, filter)
		}
	}
}

// TestForwardPage_ContinuesPastAnOutdatedStreamInfo reads a page of a stream that grew after its info was read.
func TestForwardPage_ContinuesPastAnOutdatedStreamInfo(t *testing.T) {
	t.Parallel()
	c, stream, publish := numberedStream(t, 5)
	info, err := stream.Info(t.Context())
	require.NoError(t, err)
	publish(5)

	for _, method := range []string{fetchMethodConsumer, "direct"} {
		for _, filter := range []string{"", "s.a"} {
			messages, err := c.readPage(t.Context(), stream, info, method, pageRead{filter: filter, from: 1, want: 6})
			require.NoError(t, err)
			assert.Equal(t, []uint64{1, 2, 3, 4, 5, 6}, sequences(messages), "%s %q", method, filter)
		}
	}
}

func TestExactSubjectBackward_AOneMessagePageKnowsTheStart(t *testing.T) {
	t.Parallel()
	c, _, publish := numberedStream(t, 1)
	opts := entities.GetMessagesOptions{SubjectFilter: "s.a", Limit: 1, FetchMethod: "direct"}

	resp, err := c.GetMessages(t.Context(), "S", opts)
	require.NoError(t, err)
	assert.Equal(t, []uint64{1}, browseSeqs(resp))
	assert.False(t, resp.HasMore, "nothing is stored before the first message")
	assert.Zero(t, resp.NextSeq)

	publish(1)
	resp, err = c.GetMessages(t.Context(), "S", opts)
	require.NoError(t, err)
	assert.Equal(t, []uint64{2}, browseSeqs(resp))
	assert.True(t, resp.HasMore)
	assert.Equal(t, uint64(1), resp.NextSeq)
}

// failingStream fails the read of one sequence.
type failingStream struct {
	jetstream.Stream
	seq uint64
	err error
}

func (f *failingStream) GetMsg(ctx context.Context, seq uint64, opts ...jetstream.GetMsgOpt) (*jetstream.RawStreamMsg, error) {
	if seq == f.seq {
		return nil, f.err
	}
	return f.Stream.GetMsg(ctx, seq, opts...)
}

func TestPageByNumber_AFailedReadIsNotAMissingMessage(t *testing.T) {
	t.Parallel()
	c, stream, _ := numberedStream(t, 6)
	info, err := stream.Info(t.Context())
	require.NoError(t, err)
	failure := errors.New("read refused")

	for _, filter := range []string{"", "s.a"} {
		for _, backward := range []bool{true, false} {
			read := pageRead{filter: filter, want: 51, backward: backward}
			_, err = c.readPage(t.Context(), &failingStream{Stream: stream, seq: 4, err: failure}, info, "direct", read)
			require.ErrorIs(t, err, failure)
		}
	}
}
