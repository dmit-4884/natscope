// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// followed collects what FollowStream yields.
type followed struct {
	mu       sync.Mutex
	payloads []string
	seqs     []uint64
	gaps     []entities.LiveGap
	started  *entities.LiveStarted
	err      error
	cancel   context.CancelFunc
	done     chan struct{}
}

func (f *followed) state() (payloads []string, seqs []uint64, gaps []entities.LiveGap) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.payloads...), append([]uint64(nil), f.seqs...), append([]entities.LiveGap(nil), f.gaps...)
}

// startFollowing follows stream until the test ends; pause runs before each message is taken.
func startFollowing(t *testing.T, c *Client, stream string, opts entities.FollowOptions, pause func(n int)) *followed {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	f := &followed{cancel: cancel, done: make(chan struct{})}
	started := make(chan struct{})
	go func() {
		defer close(f.done)
		n := 0
		for event, err := range c.FollowStream(ctx, stream, opts) {
			if err == nil && event.Message != nil && pause != nil {
				n++
				pause(n)
			}
			f.mu.Lock()
			switch {
			case err != nil:
				f.err = err
			case event.Started != nil:
				f.started = event.Started
				close(started)
			case event.Gap != nil:
				f.gaps = append(f.gaps, *event.Gap)
			case event.Message != nil:
				f.payloads = append(f.payloads, string(event.Message.Data))
				seq := uint64(0)
				if event.Message.Sequence != nil {
					seq = *event.Message.Sequence
				}
				f.seqs = append(f.seqs, seq)
			}
			f.mu.Unlock()
		}
	}()
	t.Cleanup(func() { cancel(); <-f.done })
	select {
	case <-started:
	case <-f.done:
	case <-time.After(10 * time.Second):
		t.Fatal("following never started")
	}
	return f
}

func (f *followed) waitFor(t *testing.T, count int) {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		payloads, _, gaps := f.state()
		if len(payloads) >= count {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d messages of %d, gaps %+v, error %v", len(payloads), count, gaps, f.err)
		}
	}
}

func numbers(from, to int) []string {
	out := make([]string, 0, to-from+1)
	for n := from; n <= to; n++ {
		out = append(out, strconv.Itoa(n))
	}
	return out
}

func followServer(t *testing.T, cfg jetstream.StreamConfig) (url string, js jetstream.JetStream, stream jetstream.Stream) {
	t.Helper()
	_, url = jetStreamServer(t)
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	js, err = jetstream.New(nc)
	require.NoError(t, err)
	stream, err = js.CreateStream(t.Context(), cfg)
	require.NoError(t, err)
	return url, js, stream
}

// publishNumbers publishes the numbers from..to at once and waits until the stream has them.
func publishNumbers(t *testing.T, js jetstream.JetStream, subject string, from, to int) {
	t.Helper()
	for n := from; n <= to; n++ {
		_, err := js.PublishAsync(subject, []byte(strconv.Itoa(n)))
		require.NoError(t, err)
	}
	select {
	case <-js.PublishAsyncComplete():
	case <-time.After(30 * time.Second):
		t.Fatal("the messages were not stored")
	}
}

func TestFollowStream_GivesEveryMessageOfABurst(t *testing.T) {
	t.Parallel()
	for name, opts := range map[string]entities.FollowOptions{"consumer": {}, "by number": {WithoutConsumer: true}} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			url, js, _ := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
			publishNumbers(t, js, "s.a", 1, 3)

			f := startFollowing(t, dialClient(t, url), "S", opts, func(n int) {
				if n == 10 {
					time.Sleep(500 * time.Millisecond)
				}
			})
			publishNumbers(t, js, "s.a", 4, 4003)
			f.waitFor(t, 4000)

			payloads, seqs, gaps := f.state()
			assert.Equal(t, numbers(4, 4003), payloads, "in order, from the first message after the start")
			assert.Equal(t, uint64(4), seqs[0])
			assert.Equal(t, uint64(4003), seqs[len(seqs)-1])
			assert.Empty(t, gaps)
			assert.Equal(t, uint64(4), f.started.NextSequence)
		})
	}
}

func TestFollowStream_GoesOnFromASequence(t *testing.T) {
	t.Parallel()
	url, js, stream := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	for n := range 20 {
		_, err := js.Publish(t.Context(), fmt.Sprintf("s.%d", n%2), []byte(strconv.Itoa(n+1)))
		require.NoError(t, err)
	}
	created := stream.CachedInfo().Created
	c := dialClient(t, url)

	for name, opts := range map[string]entities.FollowOptions{"consumer": {}, "by number": {WithoutConsumer: true}} {
		opts.FromSequence, opts.StreamCreatedAt = 11, created
		all := startFollowing(t, c, "S", opts, nil)
		all.waitFor(t, 10)
		payloads, _, gaps := all.state()
		assert.Equal(t, numbers(11, 20), payloads, name)
		assert.Empty(t, gaps, name)

		opts.SubjectFilter = "s.1"
		some := startFollowing(t, c, "S", opts, nil)
		some.waitFor(t, 5)
		payloads, _, gaps = some.state()
		assert.Equal(t, []string{"12", "14", "16", "18", "20"}, payloads, name)
		assert.Empty(t, gaps, name)
	}
}

func TestFollowStream_ShowsDeletedMessagesAsAGap(t *testing.T) {
	t.Parallel()
	url, js, stream := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	publishNumbers(t, js, "s.a", 1, 600)
	require.NoError(t, stream.DeleteMsg(t.Context(), 3))
	for seq := uint64(101); seq <= 500; seq++ {
		require.NoError(t, stream.DeleteMsg(t.Context(), seq))
	}
	c := dialClient(t, url)

	for name, opts := range map[string]entities.FollowOptions{"consumer": {}, "by number": {WithoutConsumer: true}} {
		opts.FromSequence = 1
		f := startFollowing(t, c, "S", opts, nil)
		f.waitFor(t, 199)
		_, _, gaps := f.state()
		require.NotEmpty(t, gaps, name)
		assert.Equal(t, entities.LiveGap{Reason: entities.LiveGapRemoved, Count: 1, FromSequence: 3, ToSequence: 3}, gaps[0], name)
		var missing uint64
		for _, gap := range gaps {
			missing += gap.Count
		}
		assert.Equal(t, uint64(401), missing, name)
	}
}

func TestFollowStream_PassesOverAnOldBacklogAndCountsIt(t *testing.T) {
	t.Parallel()
	url, js, _ := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	publishNumbers(t, js, "s.noise", 1, 1000)
	publishNumbers(t, js, "s.a", 1001, 2000)
	c := dialClient(t, url)

	for name, opts := range map[string]entities.FollowOptions{"consumer": {}, "by number": {WithoutConsumer: true}} {
		opts.FromSequence, opts.MaxBacklog = 11, 100
		f := startFollowing(t, c, "S", opts, nil)
		f.waitFor(t, 100)
		payloads, _, gaps := f.state()
		assert.Equal(t, numbers(1901, 2000), payloads, name)
		assert.Equal(t, []entities.LiveGap{{Reason: entities.LiveGapBacklog, Count: 1890, FromSequence: 11, ToSequence: 1900}}, gaps, name)
	}

	f := startFollowing(t, c, "S", entities.FollowOptions{FromSequence: 11, MaxBacklog: 400, SubjectFilter: "s.a"}, nil)
	f.waitFor(t, 101)
	time.Sleep(200 * time.Millisecond)
	payloads, _, gaps := f.state()
	require.Len(t, gaps, 1)
	assert.Equal(t, 1000, len(payloads)+int(gaps[0].Count), "the filter's messages are either shown or counted")
}

func TestFollowStream_NoticesAStreamThatStartedAnew(t *testing.T) {
	t.Parallel()
	url, js, stream := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	created := stream.CachedInfo().Created
	publishNumbers(t, js, "s.a", 1, 50)
	require.NoError(t, js.DeleteStream(t.Context(), "S"))
	_, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	publishNumbers(t, js, "s.a", 1, 3)

	f := startFollowing(t, dialClient(t, url), "S", entities.FollowOptions{FromSequence: 51, StreamCreatedAt: created}, nil)
	f.waitFor(t, 3)
	payloads, _, gaps := f.state()
	assert.Equal(t, numbers(1, 3), payloads)
	assert.Equal(t, []entities.LiveGap{{Reason: entities.LiveGapRecreated}}, gaps)
}

// The connection was moved to another server, whose stream of the same name has a history of its own.
func TestFollowStream_LeavesOutTheHistoryOfAnotherServer(t *testing.T) {
	t.Parallel()
	for name, retention := range map[string]jetstream.RetentionPolicy{"limits": jetstream.LimitsPolicy, "queue": jetstream.WorkQueuePolicy} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			url, js, _ := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}, Retention: retention})
			publishNumbers(t, js, "s.a", 1, 30)
			time.Sleep(clockSkew + 100*time.Millisecond)
			seen := time.Now()
			publishNumbers(t, js, "s.a", 31, 33)

			f := startFollowing(t, dialClient(t, url), "S", entities.FollowOptions{
				FromSequence: 8, StreamCreatedAt: time.Now().Add(-time.Hour), SeenAt: seen,
			}, nil)
			f.waitFor(t, 3)
			publishNumbers(t, js, "s.a", 34, 34)
			f.waitFor(t, 4)
			payloads, _, gaps := f.state()
			assert.Equal(t, numbers(31, 34), payloads)
			assert.Equal(t, []entities.LiveGap{{Reason: entities.LiveGapRecreated}}, gaps)
		})
	}
}

func TestFollowStream_EndsWhenTheStreamIsDeleted(t *testing.T) {
	t.Parallel()
	for name, opts := range map[string]entities.FollowOptions{"consumer": {}, "by number": {WithoutConsumer: true}} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			url, js, _ := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
			f := startFollowing(t, dialClient(t, url), "S", opts, nil)
			require.NoError(t, js.DeleteStream(t.Context(), "S"))
			select {
			case <-f.done:
			case <-time.After(15 * time.Second):
				t.Fatal("still following a stream that is gone")
			}
			assert.ErrorIs(t, f.err, errs.ErrStreamNotFound)
		})
	}
}

func TestFollowStream_TakesASubjectTheStreamGotLater(t *testing.T) {
	t.Parallel()
	for name, opts := range map[string]entities.FollowOptions{"consumer": {}, "by number": {WithoutConsumer: true}} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			url, js, _ := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"a.>"}})
			f := startFollowing(t, dialClient(t, url), "S", opts, nil)
			publishNumbers(t, js, "a.x", 1, 1)
			_, err := js.UpdateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"a.>", "b.>"}})
			require.NoError(t, err)
			publishNumbers(t, js, "b.x", 2, 6)
			f.waitFor(t, 6)
			payloads, _, gaps := f.state()
			assert.Equal(t, numbers(1, 6), payloads)
			assert.Empty(t, gaps)
		})
	}
}

func TestFollowStream_AFilterNoSubjectMatchesJustWaits(t *testing.T) {
	t.Parallel()
	url, js, _ := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"events.>"}})
	f := startFollowing(t, dialClient(t, url), "S", entities.FollowOptions{SubjectFilter: "login"}, nil)
	publishNumbers(t, js, "events.login.1", 1, 3)
	select {
	case <-f.done:
		t.Fatalf("it ended: %v", f.err)
	case <-time.After(followWait + 500*time.Millisecond):
	}
	payloads, _, gaps := f.state()
	assert.Empty(t, payloads)
	assert.Empty(t, gaps)
}

func TestFollowStream_KeepsGoingAfterTheServerDropsItsConsumer(t *testing.T) {
	t.Parallel()
	url, js, stream := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	c := dialClient(t, url)
	f := startFollowing(t, c, "S", entities.FollowOptions{}, nil)
	publishNumbers(t, js, "s.a", 1, 5)
	f.waitFor(t, 5)

	names := stream.ConsumerNames(t.Context())
	for name := range names.Name() {
		require.NoError(t, stream.DeleteConsumer(t.Context(), name))
	}
	require.NoError(t, names.Err())
	publishNumbers(t, js, "s.a", 6, 10)
	f.waitFor(t, 10)
	payloads, _, gaps := f.state()
	assert.Equal(t, numbers(1, 10), payloads)
	assert.Empty(t, gaps)
	overview, err := c.GetConsumersOverview(t.Context())
	require.NoError(t, err)
	assert.Empty(t, overview.Consumers, "the new consumer is still hidden as natscope's own")
	info, err := c.GetStreamInfo(t.Context(), "S")
	require.NoError(t, err)
	assert.Zero(t, info.State.Consumers, "and left out of the count")
}

func TestFollowStream_LosesNothingWhileTheLinkIsDown(t *testing.T) {
	t.Parallel()
	for name, opts := range map[string]entities.FollowOptions{"consumer": {}, "by number": {WithoutConsumer: true}} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			url, js, _ := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
			proxy := newSwitchProxy(t, strings.TrimPrefix(url, "nats://"))
			conn, err := NewDialer().Dial(t.Context(), &entities.SavedConnection{
				URLs:       []string{proxy.url},
				Connection: &entities.ConnectionConfig{ConnectTimeout: new(500 * time.Millisecond)},
				Reconnect:  &entities.ReconnectConfig{ReconnectWait: new(50 * time.Millisecond), MaxReconnects: new(int32(-1))},
			})
			require.NoError(t, err)
			t.Cleanup(conn.Close)
			f := startFollowing(t, conn.(*Client), "S", opts, nil)
			publishNumbers(t, js, "s.a", 1, 50)
			f.waitFor(t, 50)

			proxy.cutLinks()
			publishNumbers(t, js, "s.a", 51, 500)
			time.Sleep(3 * time.Second)
			proxy.restore()
			publishNumbers(t, js, "s.a", 501, 600)
			f.waitFor(t, 600)

			payloads, _, gaps := f.state()
			assert.Equal(t, numbers(1, 600), payloads)
			assert.Empty(t, gaps)
		})
	}
}

// TestFollowStream_TakesNothingFromAQueue runs next to a worker that acknowledges at once, which deletes the messages of
// a work queue, and those of an interest stream, before they can be read.
func TestFollowStream_TakesNothingFromAQueue(t *testing.T) {
	t.Parallel()
	for name, retention := range map[string]jetstream.RetentionPolicy{
		"work queue": jetstream.WorkQueuePolicy, "interest": jetstream.InterestPolicy,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			url, js, stream := followServer(t, jetstream.StreamConfig{Name: "Q", Subjects: []string{"q.>"}, Retention: retention})
			worker, err := stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: "worker", AckPolicy: jetstream.AckExplicitPolicy})
			require.NoError(t, err)
			var mu sync.Mutex
			var worked []string
			consuming, err := worker.Consume(func(msg jetstream.Msg) {
				mu.Lock()
				worked = append(worked, string(msg.Data()))
				mu.Unlock()
				_ = msg.Ack()
			})
			require.NoError(t, err)
			t.Cleanup(consuming.Stop)

			f := startFollowing(t, dialClient(t, url), "Q", entities.FollowOptions{}, nil)
			time.Sleep(200 * time.Millisecond)
			for n := 1; n <= 40; n++ {
				publishNumbers(t, js, "q.a", n, n)
				time.Sleep(5 * time.Millisecond)
			}
			publishNumbers(t, js, "q.a", 41, 1000)
			f.waitFor(t, 1000)
			require.Eventually(t, func() bool {
				mu.Lock()
				defer mu.Unlock()
				return len(worked) == 1000
			}, 10*time.Second, 10*time.Millisecond)

			payloads, _, gaps := f.state()
			assert.Equal(t, numbers(1, 1000), payloads, "all that was published shows, the finished messages too")
			assert.Empty(t, gaps)
			assert.Equal(t, numbers(1, 1000), worked, "the worker got every message once")
			require.Eventually(t, func() bool {
				info, err := stream.Info(t.Context())
				return err == nil && info.State.Msgs == 0 && info.State.Consumers == 1
			}, 10*time.Second, 10*time.Millisecond, "the stream empties as before, and has no other consumer")
		})
	}
}

func TestFollowStream_TakesNoPlaceOfALimitedNumberOfConsumers(t *testing.T) {
	t.Parallel()
	url, js, stream := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}, MaxConsumers: 1})
	f := startFollowing(t, dialClient(t, url), "S", entities.FollowOptions{}, nil)
	publishNumbers(t, js, "s.a", 1, 3)
	f.waitFor(t, 3)
	_, err := stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: "only"})
	require.NoError(t, err)
}

func TestFollowStream_LeavesTheMessagesOfAQueueInPlace(t *testing.T) {
	t.Parallel()
	c, stream := workQueueWithJobs(t, 4)
	f := startFollowing(t, c, "JOBS", entities.FollowOptions{FromSequence: 1}, nil)
	f.waitFor(t, 4)
	_, seqs, _ := f.state()
	assert.Equal(t, []uint64{1, 2, 3, 4}, seqs)
	info, err := stream.Info(t.Context())
	require.NoError(t, err)
	assert.Equal(t, uint64(4), info.State.Msgs)
	assert.Zero(t, info.State.Consumers)
}

func TestFollowStream_ReportsARefusedRead(t *testing.T) {
	t.Parallel()
	for name, tt := range map[string]struct {
		deny, subject string
		opts          entities.FollowOptions
	}{
		"create":    {deny: "$JS.API.CONSUMER.CREATE.>", subject: "$JS.API.CONSUMER.CREATE.S.>"},
		"pull":      {deny: "$JS.API.CONSUMER.MSG.NEXT.>", subject: "$JS.API.CONSUMER.MSG.NEXT.S.>"},
		"by number": {deny: "$JS.API.STREAM.MSG.GET.>", subject: "$JS.API.STREAM.MSG.GET.S", opts: entities.FollowOptions{WithoutConsumer: true, FromSequence: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c, admin := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{Allow: []string{">"}, Deny: []string{tt.deny}}})
			_, err := admin.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
			require.NoError(t, err)
			_, err = admin.Publish(t.Context(), "s.a", nil)
			require.NoError(t, err)

			start := time.Now()
			f := startFollowing(t, c, "S", tt.opts, nil)
			select {
			case <-f.done:
			case <-time.After(10 * time.Second):
				t.Fatal("nobody hears about the refusal")
			}
			permErr, ok := errors.AsType[*errs.NATSPermissionError](f.err)
			require.True(t, ok, "%v", f.err)
			assert.Equal(t, tt.subject, permErr.Subject)
			assert.Less(t, time.Since(start), 5*time.Second)
		})
	}
}
