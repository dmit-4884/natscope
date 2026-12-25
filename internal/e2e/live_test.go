// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"context"
	"fmt"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"google.golang.org/protobuf/types/known/timestamppb"

	connectionspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/connections"
	livepb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/live"
	managementpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/management"
	messagespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/messages"
	publishpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/publish"
	natstypes "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// TestLiveSubscribe opens a server-streaming live subscription, publishes on
// the subject, and asserts the message arrives as a batch event.
func TestLiveSubscribe(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()

	createResp, err := env.connections.CreateConnection(ctx, connect.NewRequest(&connectionspb.CreateConnectionRequest{
		Name: "live-conn", Urls: []string{env.natsURL},
	}))
	require.NoError(t, err)
	connID := createResp.Msg.GetConnection().GetId()

	const stream = "LIVE_FLOW"
	const subject = "live.msg"
	_, err = env.management.CreateStream(ctx, connect.NewRequest(&managementpb.CreateStreamRequest{
		ConnectionId: connID, Name: stream, Subjects: []string{subject},
	}))
	require.NoError(t, err)

	subCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	// Subscribe() doesn't return until the server flushes its first event
	// (the live loop's first tick is a deliberate no-op), so publishing must run concurrently, not after, or it deadlocks.
	stopPublishing := make(chan struct{})
	defer close(stopPublishing)
	go func() {
		ticker := time.NewTicker(150 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stopPublishing:
				return
			case <-subCtx.Done():
				return
			case <-ticker.C:
				_, _ = env.publish.PublishMessage(ctx, connect.NewRequest(&publishpb.PublishMessageRequest{
					ConnectionId: connID, Subject: subject, Data: `{"live":true}`,
				}))
			}
		}
	}()

	sub, err := env.live.Subscribe(subCtx, connect.NewRequest(&livepb.SubscribeRequest{
		ConnectionId: connID,
		Source:       &livepb.SubscribeRequest_Subjects{Subjects: &livepb.LiveSubjectsSource{Subjects: []string{subject}}},
	}))
	require.NoError(t, err)
	defer sub.Close()

	found := false
	for !found && sub.Receive() {
		for _, m := range liveMessages(sub.Msg()) {
			if m.GetSubject() == subject {
				found = true
				break
			}
		}
	}
	if !found {
		require.NoError(t, sub.Err())
	}
	assert.True(t, found, "the published message must arrive on the live subscription")
}

// TestLiveEndsWhenConnectionReplaced checks that a session outlives a new name of its connection and ends with a
// retryable error when the connection is replaced.
func TestLiveEndsWhenConnectionReplaced(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := createTestConnection(t, env, "live-replaced", env.natsURL, nil)

	const subject = "live.replaced"
	_, err := env.management.CreateStream(ctx, connect.NewRequest(&managementpb.CreateStreamRequest{
		ConnectionId: connID, Name: "LIVE_REPLACED", Subjects: []string{subject},
	}))
	require.NoError(t, err)

	subCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	stopPublishing := make(chan struct{})
	defer close(stopPublishing)
	go func() {
		ticker := time.NewTicker(150 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stopPublishing:
				return
			case <-subCtx.Done():
				return
			case <-ticker.C:
				_, _ = env.publish.PublishMessage(ctx, connect.NewRequest(&publishpb.PublishMessageRequest{
					ConnectionId: connID, Subject: subject, Data: `{"live":true}`,
				}))
			}
		}
	}()

	sub, err := env.live.Subscribe(subCtx, connect.NewRequest(&livepb.SubscribeRequest{
		ConnectionId: connID,
		Source:       &livepb.SubscribeRequest_Subjects{Subjects: &livepb.LiveSubjectsSource{Subjects: []string{subject}}},
	}))
	require.NoError(t, err)
	defer sub.Close()

	nextBatch := func() {
		t.Helper()
		for sub.Receive() {
			if sub.Msg().GetBatch() != nil {
				break
			}
		}
		require.NoError(t, sub.Err())
	}
	nextBatch()

	_, err = env.connections.UpdateConnection(ctx, connect.NewRequest(&connectionspb.UpdateConnectionRequest{
		Id: connID, Name: new("live-renamed"), Description: new("a note"),
	}))
	require.NoError(t, err)
	nextBatch()
	nextBatch()

	_, err = env.connections.UpdateConnection(ctx, connect.NewRequest(&connectionspb.UpdateConnectionRequest{
		Id: connID, ReadOnly: new(true),
	}))
	require.NoError(t, err)

	for sub.Receive() {
	}
	require.Error(t, sub.Err())
	assert.Equal(t, connect.CodeUnavailable, connect.CodeOf(sub.Err()), "%v", sub.Err())
	assert.Equal(t, "LIVE_CONNECTION_LOST", errorReason(t, sub.Err()))
}

func TestLiveSubscribeStreamWithoutOwnSubjects(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := createTestConnection(t, env, "live-derived", env.natsURL, nil)

	nc, err := nats.Connect(env.natsURL)
	require.NoError(t, err)
	defer nc.Close()
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	for _, cfg := range []jetstream.StreamConfig{
		{Name: "ORIGIN", Subjects: []string{"origin.>"}},
		{Name: "ORIGIN_MIRROR", Mirror: &jetstream.StreamSource{Name: "ORIGIN"}},
		{Name: "ORIGIN_AGG", Sources: []*jetstream.StreamSource{{Name: "ORIGIN"}}},
	} {
		_, err := js.CreateStream(ctx, cfg)
		require.NoError(t, err, cfg.Name)
	}

	for _, stream := range []string{"ORIGIN_MIRROR", "ORIGIN_AGG"} {
		t.Run(stream, func(t *testing.T) {
			subCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
			defer cancel()

			stopPublishing := make(chan struct{})
			defer close(stopPublishing)
			go func() {
				ticker := time.NewTicker(150 * time.Millisecond)
				defer ticker.Stop()
				for {
					select {
					case <-stopPublishing:
						return
					case <-subCtx.Done():
						return
					case <-ticker.C:
						_, _ = js.Publish(subCtx, "origin.event", []byte(`{"derived":true}`))
					}
				}
			}()

			sub, err := env.live.Subscribe(subCtx, connect.NewRequest(&livepb.SubscribeRequest{
				ConnectionId: connID,
				Source:       &livepb.SubscribeRequest_Stream{Stream: &livepb.LiveStreamSource{Name: stream, SubjectFilter: ">"}},
			}))
			require.NoError(t, err)
			defer sub.Close()

			found := false
			for !found && sub.Receive() {
				for _, m := range liveMessages(sub.Msg()) {
					if m.GetSubject() == "origin.event" {
						found = true
						break
					}
				}
			}
			require.NoError(t, sub.Err())
			assert.True(t, found, "messages stored in %s must reach its live subscription", stream)
		})
	}
}

// liveSession collects what a live view of a stream gets until stop.
type liveSession struct {
	started  *livepb.LiveStarted
	messages []*natstypes.NatsMessage
	subjects []string
	gaps     []*livepb.LiveGap
	counters *livepb.LiveCounters
}

// watchLive runs a live view until done says that it has seen enough. onStart runs once the view has started.
func watchLive(t *testing.T, env *e2eEnv, req *livepb.SubscribeRequest, onStart func(), done func(*liveSession) bool) *liveSession {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	sub, err := env.live.Subscribe(ctx, connect.NewRequest(req))
	require.NoError(t, err)
	defer sub.Close()

	got := &liveSession{}
	for sub.Receive() {
		event := sub.Msg()
		if event.GetStarted() != nil {
			got.started = event.GetStarted()
			if onStart != nil {
				onStart()
			}
		}
		for _, entry := range event.GetBatch().GetEntries() {
			if gap := entry.GetGap(); gap != nil {
				got.gaps = append(got.gaps, gap)
				continue
			}
			got.messages = append(got.messages, entry.GetMessage())
			got.subjects = append(got.subjects, entry.GetMessage().GetSubject())
		}
		if batch := event.GetBatch(); batch != nil {
			got.counters = batch.GetCounters()
		}
		if stats := event.GetStats(); stats != nil {
			got.counters = stats.GetCounters()
		}
		if done(got) {
			return got
		}
	}
	require.NoError(t, sub.Err())
	return got
}

func TestLiveStream_LosesNothing(t *testing.T) {
	env := setupE2E(t)
	connID := createTestConnection(t, env, "live-burst", env.natsURL, nil)
	js := jetStreamFor(t, env.natsURL)
	addStream(t, js, "BURST", "burst.>")
	publish := func(from, to int) {
		for n := from; n <= to; n++ {
			_, err := js.PublishAsync(fmt.Sprintf("burst.%d", n), nil)
			require.NoError(t, err)
		}
		<-js.PublishAsyncComplete()
	}
	subjects := func(from, to int) (out []string) {
		for n := from; n <= to; n++ {
			out = append(out, fmt.Sprintf("burst.%d", n))
		}
		return out
	}
	publish(1, 5)
	request := func(from *uint64, created *timestamppb.Timestamp) *livepb.SubscribeRequest {
		return &livepb.SubscribeRequest{ConnectionId: connID, Source: &livepb.SubscribeRequest_Stream{Stream: &livepb.LiveStreamSource{
			Name: "BURST", FromSequence: from, StreamCreatedAt: created,
		}}}
	}

	first := watchLive(t, env, request(nil, nil), func() { publish(6, 2005) }, func(s *liveSession) bool { return s.counters.GetSequence() == 2005 })
	assert.Equal(t, subjects(6, 2005), first.subjects)
	assert.Equal(t, uint64(2000), first.counters.GetReceived())
	assert.Empty(t, first.gaps)

	publish(2006, 2100)
	next := first.counters.GetSequence() + 1
	second := watchLive(t, env, request(&next, first.started.GetStreamCreatedAt()), nil, func(s *liveSession) bool { return s.counters.GetSequence() == 2100 })
	assert.Equal(t, subjects(2006, 2100), second.subjects, "it goes on where the first view stopped")
	assert.Empty(t, second.gaps)
}

// TestLiveStream_FiltersLikeTheSearch compares the live view with the search on the same messages.
func TestLiveStream_FiltersLikeTheSearch(t *testing.T) {
	env := setupE2E(t)
	connID := createTestConnection(t, env, "live-filter", env.natsURL, nil)
	js := jetStreamFor(t, env.natsURL)
	addStream(t, js, "EVENTS", "events.>")
	for i, payload := range []string{`{"user":"Ann","n":1}`, `{ "user" : "ann" }`, `plain ANN`, `{"user":"bob"}`, `caf\u00e9`, `{"at":"caf\u00e9"}`} {
		msg := &nats.Msg{Subject: fmt.Sprintf("events.login.%d", i%2), Data: []byte(payload), Header: nats.Header{}}
		if i%2 == 0 {
			msg.Header["X-Multi"] = []string{"one", "two"}
		}
		_, err := js.PublishMsg(t.Context(), msg)
		require.NoError(t, err)
	}

	for name, tt := range map[string]struct {
		subject string
		filter  *livepb.LiveFilter
		want    []string
	}{
		"text":            {filter: &livepb.LiveFilter{Text: `"user": "ann"`}, want: []string{"events.login.0", "events.login.1"}},
		"escaped text":    {filter: &livepb.LiveFilter{Text: `café`}, want: []string{"events.login.1"}},
		"expression":      {filter: &livepb.LiveFilter{Text: `ANN|bob`, Regex: true}, want: []string{"events.login.0", "events.login.1"}},
		"one of values":   {filter: &livepb.LiveFilter{HeaderName: "x-multi", HeaderValue: "one"}, want: []string{"events.login.0", "events.login.0", "events.login.0"}},
		"subject":         {subject: "events.*.1", want: []string{"events.login.1", "events.login.1", "events.login.1"}},
		"part of subject": {subject: "login"},
	} {
		t.Run(name, func(t *testing.T) {
			from := uint64(1)
			live := watchLive(t, env, &livepb.SubscribeRequest{
				ConnectionId: connID,
				Source: &livepb.SubscribeRequest_Stream{Stream: &livepb.LiveStreamSource{
					Name: "EVENTS", SubjectFilter: tt.subject, FromSequence: &from,
				}},
				Filter: tt.filter,
			}, nil, func(s *liveSession) bool {
				return s.counters.GetSequence() == 6 || (tt.want == nil && s.counters != nil)
			})

			search, err := env.messages.SearchMessages(t.Context(), connect.NewRequest(&messagespb.SearchMessagesRequest{
				ConnectionId: connID, StreamName: "EVENTS", SubjectFilter: &tt.subject, Direction: messagespb.Direction_DIRECTION_FORWARD,
				Text: tt.filter.GetText(), Regex: tt.filter.GetRegex(), HeaderName: tt.filter.GetHeaderName(), HeaderValue: tt.filter.GetHeaderValue(),
			}))
			require.NoError(t, err)
			defer search.Close()
			var found []string
			for search.Receive() {
				for _, m := range search.Msg().GetMatches().GetMessages() {
					found = append(found, m.GetSubject())
				}
			}
			require.NoError(t, search.Err())
			assert.Equal(t, tt.want, live.subjects)
			assert.Equal(t, found, live.subjects)
		})
	}
}

func TestLive_ABrowserKeepsConnectionsForItsPages(t *testing.T) {
	env := setupE2E(t)
	connID := createTestConnection(t, env, "live-slots", env.natsURL, nil)
	open := func(takeOver bool) *connect.ServerStreamForClient[livepb.LiveEvent] {
		ctx, cancel := context.WithCancel(t.Context())
		t.Cleanup(cancel)
		sub, err := env.live.Subscribe(ctx, connect.NewRequest(&livepb.SubscribeRequest{
			ConnectionId: connID, Browser: &livepb.LiveBrowser{Id: "browser", TakeOver: takeOver},
			Source: &livepb.SubscribeRequest_Subjects{Subjects: &livepb.LiveSubjectsSource{Subjects: []string{"a"}}},
		}))
		require.NoError(t, err)
		return sub
	}
	var views []*connect.ServerStreamForClient[livepb.LiveEvent]
	for range 4 {
		view := open(false)
		require.True(t, view.Receive(), view.Err())
		views = append(views, view)
	}

	fifth := open(false)
	require.False(t, fifth.Receive())
	assert.Equal(t, connect.CodeResourceExhausted, connect.CodeOf(fifth.Err()))
	assert.Equal(t, "LIVE_TOO_MANY", errorReason(t, fifth.Err()))

	require.True(t, open(true).Receive())
	for views[0].Receive() {
	}
	assert.Equal(t, connect.CodeAborted, connect.CodeOf(views[0].Err()))
	assert.Equal(t, "LIVE_TAKEN_OVER", errorReason(t, views[0].Err()))
}
