// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// TestMessages_AnAccountThatMayNotReadGetsThePermission reads a stream with messages under permissions that allow to
// inspect it and to create consumers, but not to receive a message.
func TestMessages_AnAccountThatMayNotReadGetsThePermission(t *testing.T) {
	t.Parallel()
	c, admin := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{
		Allow: []string{">"},
		Deny:  []string{"$JS.API.CONSUMER.MSG.NEXT.>", "$JS.API.DIRECT.GET.>", "$JS.API.STREAM.MSG.GET.>"},
	}})
	for name, direct := range map[string]bool{"PLAIN": false, "DIRECT": true} {
		_, err := admin.CreateStream(t.Context(), jetstream.StreamConfig{Name: name, Subjects: []string{name + ".>"}, AllowDirect: direct})
		require.NoError(t, err)
		for range 30 {
			_, err = admin.Publish(t.Context(), name+".a", []byte("x"))
			require.NoError(t, err)
		}
	}
	hourAgo := time.Now().Add(-time.Hour)

	for stream, get := range map[string]string{"PLAIN": "$JS.API.STREAM.MSG.GET.PLAIN", "DIRECT": "$JS.API.DIRECT.GET.DIRECT"} {
		for method, subject := range map[string]string{fetchMethodConsumer: "$JS.API.CONSUMER.MSG.NEXT." + stream, "direct": get} {
			for name, opts := range map[string]entities.GetMessagesOptions{
				"newest":     {},
				"oldest":     {Direction: "forward"},
				"a subject":  {SubjectFilter: stream + ".a"},
				"a wildcard": {SubjectFilter: stream + ".*"},
				"a time":     {Direction: "forward", StartTime: &hourAgo},
			} {
				opts.FetchMethod = method
				t.Run(stream+" "+method+" "+name, func(t *testing.T) {
					requireDenied(t, "GetMessages", subject, func(ctx context.Context) error {
						_, err := c.GetMessages(ctx, stream, opts)
						return err
					})
				})
			}
			t.Run(stream+" "+method+" scan", func(t *testing.T) {
				requireDenied(t, "ScanMessages", subject, func(ctx context.Context) error {
					var err error
					for _, scanErr := range c.ScanMessages(ctx, stream, entities.ScanOptions{FetchMethod: method, FromSeq: 1, ToSeq: 30}) {
						err = scanErr
					}
					return err
				})
			})
		}
	}
}

// emptyConsumer answers every pull with nothing.
type emptyConsumer struct {
	refusingConsumer
	left uint64
}

func (c *emptyConsumer) Info(context.Context) (*jetstream.ConsumerInfo, error) {
	return &jetstream.ConsumerInfo{NumPending: c.left}, nil
}

func TestEmptyPulls_AreAnErrorOnlyWhileMessagesAreLeft(t *testing.T) {
	t.Parallel()
	c := newPullClient()
	browse := func(consumer jetstream.Consumer) error {
		_, err := c.fetchBrowseWindow(t.Context(), consumer, 1, time.Millisecond, func(uint64) bool { return false })
		return err
	}
	scan := func(consumer jetstream.Consumer) error {
		var err error
		c.scanConsumerFrom(t.Context(), anyConsumerStream{consumer: consumer}, entities.ScanOptions{FromSeq: 1, ToSeq: 9}, 1, time.Millisecond,
			func(_ *entities.Message, scanErr error) bool {
				err = scanErr
				return false
			})
		return err
	}
	for name, read := range map[string]func(jetstream.Consumer) error{"browse": browse, "scan": scan} {
		silent := &emptyConsumer{left: 3}
		require.ErrorIs(t, read(silent), errs.ErrNATSTimeout, name)
		assert.Equal(t, scanEmptyFetches, silent.pulls, name)
		require.NoError(t, read(&emptyConsumer{}), "%s: the messages went away since", name)
	}
}

type anyConsumerStream struct {
	jetstream.Stream
	consumer jetstream.Consumer
}

func (s anyConsumerStream) CreateConsumer(context.Context, jetstream.ConsumerConfig) (jetstream.Consumer, error) {
	return s.consumer, nil
}

func (s anyConsumerStream) DeleteConsumer(context.Context, string) error { return nil }

func TestFetchPull_EndsWithItsContext(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err := newPullClient().fetchPull(ctx, waitingConsumer{}, 1, time.Minute)
	require.ErrorIs(t, err, context.Canceled)
}

// waitingConsumer keeps a pull open.
type waitingConsumer struct{ jetstream.Consumer }

func (waitingConsumer) CachedInfo() *jetstream.ConsumerInfo { return &jetstream.ConsumerInfo{} }

func (waitingConsumer) Fetch(int, ...jetstream.FetchOpt) (jetstream.MessageBatch, error) {
	return &fakeBatch{msgs: make(chan jetstream.Msg)}, nil
}

func TestSubscribeJetStream_ReportsARefusedPull(t *testing.T) {
	t.Parallel()
	c, admin := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{
		Allow: []string{">"}, Deny: []string{"$JS.API.CONSUMER.MSG.NEXT.>"},
	}})
	_, err := admin.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	denied := make(chan error, 8)

	sub, err := c.SubscribeJetStream(t.Context(), "S", ">", "new", func(*entities.NatsMessage) {}, func(err error) {
		select {
		case denied <- err:
		default:
		}
	})
	require.NoError(t, err)
	defer sub.Unsubscribe()

	select {
	case err := <-denied:
		permErr, ok := errors.AsType[*errs.NATSPermissionError](err)
		require.True(t, ok, "%v", err)
		assert.Contains(t, permErr.Subject, "$JS.API.CONSUMER.MSG.NEXT.S."+liveConsumerPrefix)
	case <-time.After(5 * time.Second):
		t.Fatal("nobody hears about the refusal")
	}
}
