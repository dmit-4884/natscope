// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"fmt"
	"iter"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/services/nats/clienttest"
)

// fakeStream follows by handing out the events it was given.
type fakeStream struct {
	natsclient.StreamReader
	events []entities.FollowEvent
	err    error
	opts   chan entities.FollowOptions
}

func (f *fakeStream) FollowStream(ctx context.Context, _ string, opts entities.FollowOptions) iter.Seq2[entities.FollowEvent, error] {
	return func(yield func(entities.FollowEvent, error) bool) {
		f.opts <- opts
		for _, event := range f.events {
			if !yield(event, nil) {
				return
			}
		}
		if f.err != nil {
			yield(entities.FollowEvent{}, f.err)
			return
		}
		<-ctx.Done()
	}
}

func stored(seq uint64, at time.Time, data string, headers map[string][]string) entities.FollowEvent {
	return entities.FollowEvent{Sequence: seq, Message: &entities.NatsMessage{
		Subject: "s.a", Data: []byte(data), Header: headers, Sequence: &seq, Stream: "S", Timestamp: at,
	}}
}

// feed is what a session has sent: the entries as short texts, with gaps of one run joined, and the counters after them.
type feed struct {
	entries  []string
	counters entities.LiveCounters
}

// watchStream runs a session over events until its counters have reached the last sequence.
func watchStream(t *testing.T, req *entities.LiveSubscribeRequest, events []entities.FollowEvent) feed {
	t.Helper()
	req.ConnectionID, req.Stream = "conn", &entities.LiveStreamSource{Name: "S"}
	stream := &fakeStream{events: events, opts: make(chan entities.FollowOptions, 1)}
	svc := New(clienttest.Always[natsclient.StreamReader](stream), &fakeSubscriber{}, nil, fakeCodec{}, fakeSettings{})
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()

	var got feed
	var last *entities.LiveGap
	require.NoError(t, svc.Subscribe(ctx, req, func(ev *entities.LiveEvent) error {
		if ev.Stats != nil {
			got.counters = ev.Stats.Counters
			if got.counters.Sequence == events[len(events)-1].Sequence {
				cancel()
			}
		}
		if ev.Batch == nil {
			return nil
		}
		for _, entry := range ev.Batch.Entries {
			if entry.Message != nil {
				got.entries, last = append(got.entries, fmt.Sprint(*entry.Message.NatsMessage.Sequence)), nil
				continue
			}
			gap := *entry.Gap
			if last != nil && last.Reason == gap.Reason {
				gap.Count += last.Count
				gap.FromSequence = last.FromSequence
				got.entries = got.entries[:len(got.entries)-1]
			}
			last = &gap
			got.entries = append(got.entries, fmt.Sprintf("%d missing #%d-#%d", gap.Count, gap.FromSequence, gap.ToSequence))
		}
		return nil
	}))
	require.Equal(t, events[len(events)-1].Sequence, got.counters.Sequence, "the session came to the end")
	return got
}

func TestSubscribe_AppliesTheFilterBeforeTheDisplayRate(t *testing.T) {
	t.Parallel()
	start := time.Now()
	var events []entities.FollowEvent
	for seq := uint64(1); seq <= 100; seq++ {
		data := "noise"
		if seq%20 == 0 {
			data = "wanted"
		}
		// 50 messages a second, a wanted one every 0.4 seconds.
		events = append(events, stored(seq, start.Add(time.Duration(seq)*20*time.Millisecond), data, nil))
	}
	rate := int32(3)

	got := watchStream(t, &entities.LiveSubscribeRequest{Filter: entities.MessageFilter{Text: "WANTED"}, MaxDisplayRate: &rate}, events)

	assert.Equal(t, []string{"20", "40", "60", "80", "100"}, got.entries, "fewer wanted messages than the rate allows, so none is skipped")
	assert.Equal(t, entities.LiveCounters{Received: 100, Filtered: 95, Sequence: 100}, got.counters)
}

func TestSubscribe_LeavesAGapForWhatIsOverTheRate(t *testing.T) {
	t.Parallel()
	start := time.Now()
	var events []entities.FollowEvent
	for seq := uint64(1); seq <= 30; seq++ {
		events = append(events, stored(seq, start.Add(time.Duration(seq)*100*time.Millisecond), "x", nil))
	}
	rate := int32(1)

	got := watchStream(t, &entities.LiveSubscribeRequest{MaxDisplayRate: &rate}, events)

	assert.Equal(t, []string{"1", "9 missing #2-#10", "11", "9 missing #12-#20", "21", "9 missing #22-#30"}, got.entries,
		"the rate goes by the time the messages were stored at, not by when they are read")
	assert.Equal(t, entities.LiveCounters{Received: 30, Skipped: 27, Sequence: 30}, got.counters)
}

func TestSubscribe_CountsAGapOfTheStream(t *testing.T) {
	t.Parallel()
	now := time.Now()
	got := watchStream(t, &entities.LiveSubscribeRequest{Filter: entities.MessageFilter{HeaderName: "x-multi", HeaderValue: "one"}}, []entities.FollowEvent{
		stored(1, now, "x", map[string][]string{"X-Multi": {"one", "two"}}),
		{Sequence: 8, Gap: &entities.LiveGap{Reason: entities.LiveGapRemoved, Count: 7, FromSequence: 2, ToSequence: 8}},
		stored(9, now, "x", map[string][]string{"X-Multi": {"two"}}),
		stored(10, now, "x", map[string][]string{"X-Multi": {"one"}}),
	})

	assert.Equal(t, []string{"1", "7 missing #2-#8", "10"}, got.entries)
	assert.Equal(t, entities.LiveCounters{Received: 10, Filtered: 1, Skipped: 7, Sequence: 10}, got.counters)
}

func TestSubscribe_EndsWithTheErrorOfTheStream(t *testing.T) {
	t.Parallel()
	stream := &fakeStream{err: errs.ErrStreamNotFound, opts: make(chan entities.FollowOptions, 1)}
	svc := New(clienttest.Always[natsclient.StreamReader](stream), &fakeSubscriber{}, nil, fakeCodec{}, fakeSettings{})
	from, created := uint64(7), time.Now()

	err := svc.Subscribe(t.Context(), &entities.LiveSubscribeRequest{
		ConnectionID: "conn",
		Stream:       &entities.LiveStreamSource{Name: "S", SubjectFilter: "s.*", FromSequence: &from, StreamCreatedAt: &created},
	}, func(*entities.LiveEvent) error { return nil })

	require.ErrorIs(t, err, errs.ErrStreamNotFound)
	assert.Equal(t, entities.FollowOptions{SubjectFilter: "s.*", FromSequence: 7, StreamCreatedAt: created, MaxBacklog: maxBacklog}, <-stream.opts)
}

func TestSubscribe_RefusesARequestThatCannotWork(t *testing.T) {
	t.Parallel()
	svc := New(nil, &fakeSubscriber{}, nil, fakeCodec{}, fakeSettings{})
	for name, req := range map[string]*entities.LiveSubscribeRequest{
		"no source":       {},
		"no subject":      {Subjects: &entities.LiveSubjectsSource{}},
		"subject":         {Subjects: &entities.LiveSubjectsSource{Subjects: []string{"a..b"}}},
		"muted subject":   {Subjects: &entities.LiveSubjectsSource{Subjects: []string{"a"}, Exclude: []string{"a.>.b"}}},
		"subject filter":  {Stream: &entities.LiveStreamSource{Name: "S", SubjectFilter: "a b"}},
		"expression":      {Stream: &entities.LiveStreamSource{Name: "S"}, Filter: entities.MessageFilter{Text: "(", Regex: true}},
		"value, no name":  {Stream: &entities.LiveStreamSource{Name: "S"}, Filter: entities.MessageFilter{HeaderValue: "one"}},
		"wildcard inside": {Stream: &entities.LiveStreamSource{Name: "S", SubjectFilter: "a.>.b"}},
	} {
		_, invalid := svc.Subscribe(t.Context(), req, nil).(*errs.NATSValidationError) //nolint:errorlint // not wrapped
		assert.True(t, invalid, name)
	}
}

func TestSubscribe_TellsOfADisconnectInItsPlace(t *testing.T) {
	t.Parallel()
	sub, events, stop := startFakeSession(t, "orders.>")
	defer stop()

	sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.a", Data: []byte("before")})
	before := time.Now()
	sub.down.Store(true)
	nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Connection != nil })
	sub.back.Add(1)
	sub.down.Store(false)
	sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.a", Data: []byte("after")})

	var gap *entities.LiveGap
	for gap == nil {
		batch := nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Batch != nil }).Batch
		for i, entry := range batch.Entries {
			if entry.Gap == nil {
				assert.Equal(t, "before", string(entry.Message.NatsMessage.Data), "nothing newer comes before the gap")
				continue
			}
			gap = entry.Gap
			require.Greater(t, len(batch.Entries), i+1)
			assert.Equal(t, "after", string(batch.Entries[i+1].Message.NatsMessage.Data))
			break
		}
	}
	assert.Equal(t, entities.LiveGapDisconnected, gap.Reason)
	assert.Zero(t, gap.Count, "nobody knows how many")
	assert.WithinDuration(t, before, *gap.Since, 2*batchInterval)
	assert.False(t, gap.Until.Before(*gap.Since))
}

func TestArrivals_CountsWhatFindsNoRoomInItsPlace(t *testing.T) {
	t.Parallel()
	a := newArrivals(func() uint64 { return 0 })
	half := make([]byte, maxArrivalBytes/2)
	for _, subject := range []string{"1", "2", "3", "4"} {
		a.add(&entities.NatsMessage{Subject: subject, Data: half})
	}
	taken := a.take()
	a.passed(taken[0].message)
	a.add(&entities.NatsMessage{Subject: "5", Data: make([]byte, 2*maxArrivalBytes)})

	require.Len(t, taken, 2)
	assert.Equal(t, "1", taken[0].message.Subject)
	assert.Equal(t, &entities.LiveGap{Reason: entities.LiveGapOverflow, Count: 3}, taken[1].gap)
	left := a.take()
	require.Len(t, left, 1)
	assert.Equal(t, "5", left[0].message.Subject, "a message larger than the limit fits when it is alone")
}

func TestArrivals_CountsWhatTheClientDropped(t *testing.T) {
	t.Parallel()
	a := newArrivals(func() uint64 { return 0 })
	a.check(false, 3)
	a.check(false, 3)
	a.add(&entities.NatsMessage{Subject: "1"})
	a.check(false, 5)
	taken := a.take()
	require.Len(t, taken, 3)
	assert.Equal(t, uint64(3), taken[0].gap.Count)
	assert.Equal(t, uint64(2), taken[2].gap.Count)
}

func TestSlots_KeepConnectionsFreeForThePages(t *testing.T) {
	t.Parallel()
	s := newSlots()
	mine := &entities.LiveBrowser{ID: "mine"}
	var places []*slot
	var releases []func()
	for range maxBrowserSlots {
		place, release, err := s.acquire(t.Context(), mine)
		require.NoError(t, err)
		places, releases = append(places, place), append(releases, release)
	}

	_, _, err := s.acquire(t.Context(), mine)
	require.ErrorIs(t, err, errs.ErrLiveTooMany)
	_, _, err = s.acquire(t.Context(), &entities.LiveBrowser{ID: "other"})
	require.NoError(t, err, "another browser has its own connections")
	_, _, err = s.acquire(t.Context(), nil)
	require.NoError(t, err)

	_, releaseTaken, err := s.acquire(t.Context(), &entities.LiveBrowser{ID: "mine", TakeOver: true})
	require.NoError(t, err)
	select {
	case <-places[0].lost:
	default:
		t.Fatal("the oldest call still runs")
	}
	select {
	case <-places[1].lost:
		t.Fatal("a second call ended")
	default:
	}
	releases[0]()
	_, _, err = s.acquire(t.Context(), mine)
	require.ErrorIs(t, err, errs.ErrLiveTooMany, "the end of the call that lost its place frees none")
	time.AfterFunc(placeWait/5, releaseTaken)
	_, _, err = s.acquire(t.Context(), mine)
	require.NoError(t, err, "a call waits a moment for the one before it to end")
}

func TestSubscribe_EndsWhenAnotherTabTakesOver(t *testing.T) {
	t.Parallel()
	svc := New(nil, &fakeSubscriber{onDenied: map[string]func(error){}, handlers: map[string]entities.MessageHandler{}}, nil, fakeCodec{}, fakeSettings{})
	request := func(takeOver bool) *entities.LiveSubscribeRequest {
		return &entities.LiveSubscribeRequest{
			ConnectionID: "conn", Subjects: &entities.LiveSubjectsSource{Subjects: []string{"a"}},
			Browser: &entities.LiveBrowser{ID: "b", TakeOver: takeOver},
		}
	}
	ended := make(chan error, maxBrowserSlots+1)
	run := func(takeOver bool) {
		started := make(chan struct{}, 100)
		go func() {
			ended <- svc.Subscribe(t.Context(), request(takeOver), func(*entities.LiveEvent) error {
				started <- struct{}{}
				return nil
			})
		}()
		<-started
	}
	for range maxBrowserSlots {
		run(false)
	}
	run(true)
	require.ErrorIs(t, <-ended, errs.ErrLiveTakenOver)
	assert.Empty(t, ended)
}

func TestSubscribe_SaysWhatWasReloaded(t *testing.T) {
	t.Parallel()
	svc := New(nil, &fakeSubscriber{onDenied: map[string]func(error){}, handlers: map[string]entities.MessageHandler{}}, nil, fakeCodec{}, fakeSettings{})
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	events := make(chan *entities.LiveEvent, 64)
	go func() {
		_ = svc.Subscribe(ctx, &entities.LiveSubscribeRequest{
			ConnectionID: "conn", Subjects: &entities.LiveSubjectsSource{Subjects: []string{"a"}},
		}, func(ev *entities.LiveEvent) error {
			events <- ev
			return nil
		})
	}()
	reloaded := func(ev *entities.LiveEvent) bool { return ev.Reload != nil }
	nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Started != nil })

	svc.BroadcastReload(entities.LiveReloadMappings)
	assert.Equal(t, entities.LiveReloadMappings, nextEvent(t, events, reloaded).Reload.Cause, "a quiet session hears it too")
	svc.BroadcastReload(entities.LiveReloadSchemas)
	assert.Equal(t, entities.LiveReloadSchemas, nextEvent(t, events, reloaded).Reload.Cause)
}

func TestSpeedMeter_TellsNothingUntilItHasMeasured(t *testing.T) {
	t.Parallel()
	m := speedMeter{}
	m.add(10)
	m.tick(time.Second)
	m.started = true
	for range speedFirst - 1 {
		m.add(100)
		m.add(100)
		m.tick(time.Second)
		messages, bytes := m.speed()
		assert.Nil(t, messages)
		assert.Nil(t, bytes)
	}
	m.add(100)
	m.tick(time.Second)
	messages, bytes := m.speed()
	require.NotNil(t, messages)
	assert.InDelta(t, 5.0/3, *messages, 0.001)
	assert.InDelta(t, 500.0/3, *bytes, 0.001)
	for range speedWindow {
		m.tick(time.Second)
	}
	messages, _ = m.speed()
	assert.Zero(t, *messages, "what is older than the window does not count")
}
