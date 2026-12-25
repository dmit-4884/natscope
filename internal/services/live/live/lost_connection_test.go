// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"

	natssvcimpl "github.com/dmit-4884/natscope/internal/services/nats/nats"
	connectionsstorage "github.com/dmit-4884/natscope/internal/storages/connections"
)

// mortalClient is a client whose connection can end for good.
type mortalClient struct {
	natsclient.Client
	dead atomic.Bool
}

func (c *mortalClient) IsConnected() bool { return !c.dead.Load() }

func (c *mortalClient) IsReconnecting() bool { return false }

func (c *mortalClient) Reconnects() uint64 { return 0 }

func (c *mortalClient) Status() string { return "CLOSED" }

func (c *mortalClient) Close() { c.dead.Store(true) }

func (c *mortalClient) Subscribe(context.Context, string, entities.MessageHandler, func(error)) (entities.Subscription, error) {
	return fakeSubscription{}, nil
}

type mortalDialer struct {
	natsclient.Dialer
	mu      sync.Mutex
	clients []*mortalClient
}

func (d *mortalDialer) Dial(context.Context, *entities.SavedConnection) (natsclient.Client, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	c := &mortalClient{}
	d.clients = append(d.clients, c)
	return c, nil
}

type anyConnection struct{ connectionsstorage.Storage }

func (anyConnection) Get(context.Context, string) (*entities.SavedConnection, error) {
	return &entities.SavedConnection{}, nil
}

// startSession runs a session until it ends; started closes with its first event.
func startSession(t *testing.T, svc *Service, connectionID string) (started chan struct{}, ended chan error) {
	t.Helper()
	started, ended = make(chan struct{}), make(chan error, 1)
	var once sync.Once
	go func() {
		ended <- svc.Subscribe(t.Context(), &entities.LiveSubscribeRequest{
			ConnectionID: connectionID, Subjects: &entities.LiveSubjectsSource{Subjects: []string{"orders.>"}},
		}, func(*entities.LiveEvent) error {
			once.Do(func() { close(started) })
			return nil
		})
	}()
	return started, ended
}

// TestSubscribe_ANewSessionOutlivesTheDeadClientItReplaces opens a session on a connection that has ended for good. The
// pool drops the dead client for it, which ends the session that used it and not the new one.
func TestSubscribe_ANewSessionOutlivesTheDeadClientItReplaces(t *testing.T) {
	t.Parallel()
	dialer := &mortalDialer{}
	nats := natssvcimpl.New(dialer, anyConnection{})
	svc := New(nil, natssvcimpl.As(nats, func(c natsclient.Client) natsclient.Subscriber { return c }), nil, nats, fakeCodec{}, fakeSettings{})
	oldStarted, oldEnded := startSession(t, svc, "c1")
	<-oldStarted
	otherStarted, otherEnded := startSession(t, svc, "c2")
	<-otherStarted
	dialer.clients[0].dead.Store(true)

	started, ended := startSession(t, svc, "c1")
	<-started

	require.ErrorIs(t, <-oldEnded, errs.ErrLiveConnectionLost)
	select {
	case err := <-ended:
		t.Fatalf("the new session ended: %v", err)
	case err := <-otherEnded:
		t.Fatalf("the session of another connection ended: %v", err)
	case <-time.After(3 * batchInterval):
	}
	assert.Len(t, dialer.clients, 3)

	nats.DisconnectFromPool("c1")
	require.ErrorIs(t, <-ended, errs.ErrLiveConnectionLost)
}
