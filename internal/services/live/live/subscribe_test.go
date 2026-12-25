// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"errors"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"
	"github.com/dmit-4884/natscope/internal/services/nats/clienttest"

	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
)

type fakeSubscription struct{ pattern, hides string }

func (fakeSubscription) Unsubscribe() error { return nil }

func (fakeSubscription) Dropped() int { return 0 }

func (f fakeSubscription) Delivers(subject string) bool {
	if f.hides != "" && !strings.HasPrefix(f.pattern, f.hides) && strings.HasPrefix(subject, f.hides) {
		return false
	}
	return natssubject.MatchSubject(f.pattern, subject)
}

type fakeSubscriber struct {
	mu       sync.Mutex
	onDenied map[string]func(error)
	handlers map[string]entities.MessageHandler
	// hides is the inbox prefix whose messages reach only a subject that names it.
	hides string
	down  atomic.Bool
	back  atomic.Uint64
	gone  chan struct{}
}

func (f *fakeSubscriber) Subscribe(_ context.Context, subject string, handler entities.MessageHandler, onDenied func(error)) (entities.Subscription, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.onDenied[subject] = onDenied
	f.handlers[subject] = handler
	return fakeSubscription{pattern: subject, hides: f.hides}, nil
}

func (f *fakeSubscriber) ConnectionGone(context.Context, string) (<-chan struct{}, error) {
	return f.gone, nil
}

func (f *fakeSubscriber) LinkDown(string) bool { return f.down.Load() }

func (f *fakeSubscriber) Reconnects(string) uint64 { return f.back.Load() }

func (f *fakeSubscriber) deny(t *testing.T, subject string) {
	t.Helper()
	f.mu.Lock()
	fn := f.onDenied[subject]
	f.mu.Unlock()
	require.NotNil(t, fn, "no onDenied registered for %q", subject)
	fn(&errs.NATSPermissionError{Operation: errs.PermissionOperationSubscribe, Subject: subject})
}

func (f *fakeSubscriber) deliver(t *testing.T, subject string, msg *entities.NatsMessage) {
	t.Helper()
	f.mu.Lock()
	handler := f.handlers[subject]
	f.mu.Unlock()
	require.NotNil(t, handler)
	handler(msg)
}

type fakeDecoder struct{}

func (fakeDecoder) Decode(context.Context, string, []byte) *entities.DecodeResult { return nil }

type fakeCodec struct{ protosvc.Codec }

func (fakeCodec) NewDecoder(context.Context, bool) protosvc.Decoder { return fakeDecoder{} }

// newService makes a live service over doubles; nil stands for one the test does without.
func newService(streams natsclient.StreamReader, sub *fakeSubscriber, kv natsclient.KVReader) *Service {
	return New(
		clienttest.Always(streams), clienttest.Always[natsclient.Subscriber](sub), clienttest.Always(kv), sub, fakeCodec{}, fakeSettings{},
	)
}

type fakeSettings struct{ settingssvc.Service }

func (fakeSettings) Get(context.Context) (*entities.UserSettings, error) {
	return nil, errors.New("no settings")
}

func TestSubscribe_ReportsADeniedSubjectAndKeepsTheOthers(t *testing.T) {
	t.Parallel()

	sub := &fakeSubscriber{onDenied: map[string]func(error){}, handlers: map[string]entities.MessageHandler{}}
	svc := newService(nil, sub, nil)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	events := make(chan *entities.LiveEvent, 16)
	done := make(chan error, 1)
	go func() {
		done <- svc.Subscribe(ctx, &entities.LiveSubscribeRequest{
			ConnectionID: "conn",
			Subjects:     &entities.LiveSubjectsSource{Subjects: []string{"orders.>", "secret.>"}},
		}, func(ev *entities.LiveEvent) error {
			events <- ev
			return nil
		})
	}()

	require.Eventually(t, func() bool {
		sub.mu.Lock()
		defer sub.mu.Unlock()
		return len(sub.onDenied) == 2
	}, 5*time.Second, 10*time.Millisecond)

	sub.deny(t, "secret.>")
	sub.deny(t, "secret.>")
	denied := nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Error != nil })
	assert.Equal(t, liveErrSubscribePermissionDenied, denied.Error.Code)
	assert.Equal(t, `no permission to subscribe to "secret.>"`, denied.Error.Message)
	assert.Equal(t, &entities.AccessCheck{
		Status:    entities.AccessDenied,
		Operation: errs.PermissionOperationSubscribe,
		Subject:   "secret.>",
	}, denied.Error.Access)

	sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.created", Data: []byte(`{}`), Reply: "_INBOX.x"})
	batch := nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Batch != nil })
	require.Len(t, messagesOf(batch), 1)
	assert.Equal(t, "_INBOX.x", messagesOf(batch)[0].NatsMessage.Reply)

	select {
	case ev := <-events:
		assert.Nil(t, ev.Error, "the same subject is reported once")
	default:
	}

	cancel()
	require.NoError(t, <-done)
}

func TestSubscribe_ACoveredSubjectTakesOverWhenItsWildcardIsDenied(t *testing.T) {
	t.Parallel()

	sub := &fakeSubscriber{onDenied: map[string]func(error){}, handlers: map[string]entities.MessageHandler{}}
	svc := newService(nil, sub, nil)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	events := make(chan *entities.LiveEvent, 16)
	done := make(chan error, 1)
	go func() {
		done <- svc.Subscribe(ctx, &entities.LiveSubscribeRequest{
			ConnectionID: "conn",
			Subjects:     &entities.LiveSubjectsSource{Subjects: []string{"orders.>", "orders.created"}},
		}, func(ev *entities.LiveEvent) error {
			events <- ev
			return nil
		})
	}()

	require.Eventually(t, func() bool {
		sub.mu.Lock()
		defer sub.mu.Unlock()
		return len(sub.handlers) == 2
	}, 5*time.Second, 10*time.Millisecond, "a literal subject covered by a wildcard is subscribed too")

	sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.created", Data: []byte("early")})
	sub.deliver(t, "orders.created", &entities.NatsMessage{Subject: "orders.created", Data: []byte("early")})
	sub.deny(t, "orders.>")
	nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Error != nil })
	sub.deliver(t, "orders.created", &entities.NatsMessage{Subject: "orders.created", Data: []byte("late")})

	assert.Equal(t, map[string]int{"early": 1, "late": 1}, collectPayloads(t, events, "late"),
		"while the wildcard delivers, the covered copy is dropped; once it is denied, the covered subject takes over")

	cancel()
	require.NoError(t, <-done)
}

func TestSubscribe_OverlappingSubjectsDeliverAMessageOnce(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		targets  []string
		subject  string
		carriers []string
	}{
		{name: "wildcard under a wider wildcard", targets: []string{">", "orders.>"}, subject: "orders.created", carriers: []string{">", "orders.>"}},
		{name: "wider wildcard listed second", targets: []string{"orders.>", ">"}, subject: "orders.created", carriers: []string{"orders.>", ">"}},
		{name: "partial overlap", targets: []string{"orders.*", "*.created"}, subject: "orders.created", carriers: []string{"orders.*", "*.created"}},
		{name: "literal under a wildcard", targets: []string{"orders.created", "orders.>"}, subject: "orders.created", carriers: []string{"orders.created", "orders.>"}},
		{name: "system subject under the full wildcard", targets: []string{">", "$JS.EVENT.>"}, subject: "$JS.EVENT.ADVISORY.X", carriers: []string{">", "$JS.EVENT.>"}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			sub, events, stop := startFakeSession(t, tt.targets...)
			defer stop()

			for _, carrier := range tt.carriers {
				sub.deliver(t, carrier, &entities.NatsMessage{Subject: tt.subject, Data: []byte("once")})
			}
			sub.deliver(t, tt.carriers[0], &entities.NatsMessage{Subject: tt.subject, Data: []byte("end")})
			for _, carrier := range tt.carriers[1:] {
				sub.deliver(t, carrier, &entities.NatsMessage{Subject: tt.subject, Data: []byte("end")})
			}

			assert.Equal(t, map[string]int{"once": 1, "end": 1}, collectPayloads(t, events, "end"))
		})
	}
}

func TestSubscribe_TheNextSubjectDeliversWhenAnOverlappingOneIsDenied(t *testing.T) {
	t.Parallel()

	sub, events, stop := startFakeSession(t, ">", "orders.>")
	defer stop()

	sub.deny(t, ">")
	nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Error != nil })
	sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.created", Data: []byte("end")})

	assert.Equal(t, map[string]int{"end": 1}, collectPayloads(t, events, "end"))
}

func TestSubscribe_ARequestedDisplayRateOverridesTheSetting(t *testing.T) {
	t.Parallel()

	rate := int32(1)
	sub, events, stop := startFakeSessionWith(t, &entities.LiveSubscribeRequest{
		ConnectionID:   "conn",
		Subjects:       &entities.LiveSubjectsSource{Subjects: []string{"orders.>"}},
		MaxDisplayRate: &rate,
	})
	defer stop()

	for range 3 {
		sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.created", Data: []byte("burst")})
	}
	sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.created", Data: []byte("end")})

	seen := map[string]int{}
	deadline := time.After(700 * time.Millisecond)
	for collecting := true; collecting; {
		select {
		case ev := <-events:
			if ev.Batch == nil {
				continue
			}
			for _, m := range messagesOf(ev) {
				seen[string(m.NatsMessage.Data)]++
			}
		case <-deadline:
			collecting = false
		}
	}
	assert.Equal(t, map[string]int{"burst": 1}, seen, "a rate of 1 msg/s shows the first message of a burst and skips the rest")
}

func startFakeSession(t *testing.T, subjects ...string) (*fakeSubscriber, <-chan *entities.LiveEvent, func()) {
	t.Helper()
	return startFakeSessionWith(t, &entities.LiveSubscribeRequest{ConnectionID: "conn", Subjects: &entities.LiveSubjectsSource{Subjects: subjects}})
}

func startFakeSessionWith(t *testing.T, req *entities.LiveSubscribeRequest) (*fakeSubscriber, <-chan *entities.LiveEvent, func()) {
	t.Helper()
	return startFakeSessionOn(t, &fakeSubscriber{onDenied: map[string]func(error){}, handlers: map[string]entities.MessageHandler{}}, req)
}

func startFakeSessionOn(t *testing.T, sub *fakeSubscriber, req *entities.LiveSubscribeRequest) (*fakeSubscriber, <-chan *entities.LiveEvent, func()) {
	t.Helper()

	svc := newService(nil, sub, nil)
	ctx, cancel := context.WithCancel(t.Context())

	events := make(chan *entities.LiveEvent, 64)
	done := make(chan error, 1)
	go func() {
		done <- svc.Subscribe(ctx, req, func(ev *entities.LiveEvent) error {
			events <- ev
			return nil
		})
	}()

	require.Eventually(t, func() bool {
		sub.mu.Lock()
		defer sub.mu.Unlock()
		return len(sub.handlers) == len(req.Subjects.Subjects)
	}, 5*time.Second, 10*time.Millisecond)

	return sub, events, func() {
		cancel()
		require.NoError(t, <-done)
	}
}

func messagesOf(ev *entities.LiveEvent) (out []*entities.LiveMessage) {
	for _, entry := range ev.Batch.Entries {
		if entry.Message != nil {
			out = append(out, entry.Message)
		}
	}
	return out
}

func collectPayloads(t *testing.T, events <-chan *entities.LiveEvent, last string) map[string]int {
	t.Helper()
	seen := map[string]int{}
	for seen[last] == 0 {
		batch := nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Batch != nil })
		for _, m := range messagesOf(batch) {
			seen[string(m.NatsMessage.Data)]++
		}
	}
	select {
	case ev := <-events:
		if ev.Batch != nil {
			for _, m := range messagesOf(ev) {
				seen[string(m.NatsMessage.Data)]++
			}
		}
	case <-time.After(300 * time.Millisecond):
	}
	return seen
}

func nextEvent(t *testing.T, events <-chan *entities.LiveEvent, match func(*entities.LiveEvent) bool) *entities.LiveEvent {
	t.Helper()
	return nextEventWithin(t, events, 5*time.Second, match)
}

func nextEventWithin(t *testing.T, events <-chan *entities.LiveEvent, wait time.Duration, match func(*entities.LiveEvent) bool) *entities.LiveEvent {
	t.Helper()
	deadline := time.After(wait)
	for {
		select {
		case ev := <-events:
			if match(ev) {
				return ev
			}
		case <-deadline:
			t.Fatal("no matching live event")
			return nil
		}
	}
}

func TestSubscribe_ReportsTheNATSConnectionGoingDownAndBack(t *testing.T) {
	t.Parallel()

	sub, events, stop := startFakeSession(t, "orders.>")
	defer stop()

	sub.down.Store(true)
	down := nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Connection != nil })
	assert.False(t, down.Connection.Connected)

	sub.down.Store(false)
	up := nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Connection != nil })
	assert.True(t, up.Connection.Connected)
}

func TestSubscribe_ExcludedSubjectsDoNotUseTheDisplayRate(t *testing.T) {
	t.Parallel()

	rate := int32(1)
	sub, events, stop := startFakeSessionWith(t, &entities.LiveSubscribeRequest{
		ConnectionID:   "conn",
		Subjects:       &entities.LiveSubjectsSource{Subjects: []string{">"}, Exclude: []string{"metrics.>"}},
		MaxDisplayRate: &rate,
	})
	defer stop()

	for range 5 {
		sub.deliver(t, ">", &entities.NatsMessage{Subject: "metrics.cpu", Data: []byte("noise")})
	}
	sub.deliver(t, ">", &entities.NatsMessage{Subject: "orders.created", Data: []byte("wanted")})

	assert.Equal(t, map[string]int{"wanted": 1}, collectPayloads(t, events, "wanted"))
	var stats *entities.LiveStats
	deadline := time.After(2*statsInterval + 2*time.Second)
	for stats == nil {
		select {
		case ev := <-events:
			stats = ev.Stats
		case <-deadline:
			t.Fatal("no stats")
		}
	}
	assert.Zero(t, stats.Counters.Skipped, "a muted message is not a skipped one")
	assert.Equal(t, uint64(1), stats.Counters.Received, "muted messages stay out of the counters")
}

func TestSubscribe_MutedSubjectsTakeNoRoomFromWantedOnes(t *testing.T) {
	t.Parallel()

	sub := &fakeSubscriber{onDenied: map[string]func(error){}, handlers: map[string]entities.MessageHandler{}}
	svc := newService(nil, sub, nil)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	entered, release := make(chan struct{}), make(chan struct{})
	var blockOnce sync.Once
	events := make(chan *entities.LiveEvent, 256)
	done := make(chan error, 1)
	go func() {
		done <- svc.Subscribe(ctx, &entities.LiveSubscribeRequest{
			ConnectionID: "conn",
			Subjects:     &entities.LiveSubjectsSource{Subjects: []string{">"}, Exclude: []string{"metrics.>"}},
		}, func(ev *entities.LiveEvent) error {
			if ev.Batch != nil {
				blockOnce.Do(func() {
					close(entered)
					<-release
				})
			}
			events <- ev
			return nil
		})
	}()
	require.Eventually(t, func() bool {
		sub.mu.Lock()
		defer sub.mu.Unlock()
		return len(sub.handlers) == 1
	}, 5*time.Second, 10*time.Millisecond)

	sub.deliver(t, ">", &entities.NatsMessage{Subject: "orders.a", Data: []byte("w1")})
	<-entered
	for range 150 {
		sub.deliver(t, ">", &entities.NatsMessage{Subject: "metrics.cpu", Data: []byte("noise")})
	}
	sub.deliver(t, ">", &entities.NatsMessage{Subject: "orders.b", Data: []byte("w2")})
	close(release)

	assert.Equal(t, map[string]int{"w1": 1, "w2": 1}, collectPayloads(t, events, "w2"))
	stats := nextEventWithin(t, events, 2*statsInterval+2*time.Second, func(ev *entities.LiveEvent) bool { return ev.Stats != nil && ev.Stats.Counters.Received > 0 }).Stats
	assert.Equal(t, uint64(2), stats.Counters.Received)
	assert.Zero(t, stats.Counters.Skipped)

	cancel()
	require.NoError(t, <-done)
}

func TestSubscribe_AnAllowedSubjectKeepsItsMessagesUntilAnEarlierWildcardProvesLive(t *testing.T) {
	t.Parallel()

	sub, events, stop := startFakeSession(t, ">", "orders.>")
	defer stop()

	sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.created", Data: []byte("first")})

	assert.Equal(t, map[string]int{"first": 1}, collectPayloads(t, events, "first"),
		"the wildcard may still be refused, so the covered subject delivers until the wildcard has delivered")
}

func TestSubscribe_ACopyThatArrivesBeforeTheWildcardsIsShownOnce(t *testing.T) {
	t.Parallel()

	sub, events, stop := startFakeSession(t, ">", "orders.created")
	defer stop()

	sub.deliver(t, "orders.created", &entities.NatsMessage{Subject: "orders.created", Data: []byte("once")})
	sub.deliver(t, ">", &entities.NatsMessage{Subject: "orders.created", Data: []byte("once")})
	sub.deliver(t, ">", &entities.NatsMessage{Subject: "orders.created", Data: []byte("end")})
	sub.deliver(t, "orders.created", &entities.NatsMessage{Subject: "orders.created", Data: []byte("end")})

	assert.Equal(t, map[string]int{"once": 1, "end": 1}, collectPayloads(t, events, "end"))
}

func TestSubscribe_AHeldCopyIsShownAtOnceWhenTheWildcardIsDenied(t *testing.T) {
	t.Parallel()

	sub, events, stop := startFakeSession(t, ">", "orders.created")
	defer stop()

	sub.deliver(t, "orders.created", &entities.NatsMessage{Subject: "orders.created", Data: []byte("held")})
	start := time.Now()
	sub.deny(t, ">")

	assert.Equal(t, map[string]int{"held": 1}, collectPayloads(t, events, "held"))
	assert.Less(t, time.Since(start), time.Second)
}

func TestSubscribe_AnInboxSubjectShowsWhatTheFullWildcardHides(t *testing.T) {
	t.Parallel()

	sub, events, stop := startFakeSessionOn(t,
		&fakeSubscriber{onDenied: map[string]func(error){}, handlers: map[string]entities.MessageHandler{}, hides: "_INBOX_alice."},
		&entities.LiveSubscribeRequest{
			ConnectionID: "conn",
			Subjects:     &entities.LiveSubjectsSource{Subjects: []string{">", "_INBOX_alice.>"}},
		})
	defer stop()

	sub.deliver(t, ">", &entities.NatsMessage{Subject: "orders.created", Data: []byte("other")})
	start := time.Now()
	sub.deliver(t, "_INBOX_alice.>", &entities.NatsMessage{Subject: "_INBOX_alice.abc", Data: []byte("reply")})

	assert.Equal(t, map[string]int{"other": 1, "reply": 1}, collectPayloads(t, events, "reply"))
	assert.Less(t, time.Since(start), time.Second)
}

func TestSubscribe_HoldsNoMoreThanItsByteBudget(t *testing.T) {
	t.Parallel()

	sub, events, stop := startFakeSession(t, ">", "orders.created")
	defer stop()

	big := make([]byte, maxHeldBytes/2+1)
	sub.deliver(t, "orders.created", &entities.NatsMessage{Subject: "orders.created", Data: big})
	start := time.Now()
	sub.deliver(t, "orders.created", &entities.NatsMessage{Subject: "orders.created", Data: append([]byte("over"), big...)})

	batch := nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Batch != nil })
	assert.Less(t, time.Since(start), holdTimeout/2, "a copy past the byte budget is shown, not held")
	require.NotEmpty(t, messagesOf(batch))
}

func TestSubscribe_MutedSubjectsStayOutOfTheRate(t *testing.T) {
	t.Parallel()

	sub, events, stop := startFakeSessionWith(t, &entities.LiveSubscribeRequest{
		ConnectionID: "conn",
		Subjects:     &entities.LiveSubjectsSource{Subjects: []string{">"}, Exclude: []string{"metrics.>"}},
	})
	defer stop()

	time.Sleep(statsInterval + 500*time.Millisecond)
	for range 50 {
		sub.deliver(t, ">", &entities.NatsMessage{Subject: "metrics.cpu", Data: []byte("noise")})
	}

	stats := nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Stats != nil }).Stats
	assert.Zero(t, stats.MessagesPerSecond)
	assert.Zero(t, stats.Counters.Received)
}

// TestSubscribe_FollowsABurstWithOneEmptyEvent covers what makes WebKit show the last batch of a burst.
func TestSubscribe_FollowsABurstWithOneEmptyEvent(t *testing.T) {
	t.Parallel()
	sub, events, stop := startFakeSession(t, "orders.>")
	defer stop()
	sub.deliver(t, "orders.>", &entities.NatsMessage{Subject: "orders.created", Data: []byte("{}")})
	nextEvent(t, events, func(ev *entities.LiveEvent) bool { return ev.Batch != nil })

	empty := 0
	for quiet := time.After(5 * batchInterval); ; {
		select {
		case ev := <-events:
			if *ev == (entities.LiveEvent{}) {
				empty++
			}
			continue
		case <-quiet:
		}
		break
	}
	assert.Equal(t, 1, empty)
}

func TestSubscribe_SaysAtOnceThatTheSubscriptionsStarted(t *testing.T) {
	t.Parallel()

	start := time.Now()
	_, events, stop := startFakeSession(t, "orders.>")
	defer stop()

	first := nextEvent(t, events, func(*entities.LiveEvent) bool { return true })
	require.NotNil(t, first.Started)
	assert.Less(t, time.Since(start), time.Second)
}
