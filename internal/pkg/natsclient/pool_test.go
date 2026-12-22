// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsclient

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// fakeClient embeds a nil Client, so unexercised methods panic.
type fakeClient struct {
	Client
	connected bool
}

func (f *fakeClient) IsConnected() bool    { return f.connected }
func (f *fakeClient) IsReconnecting() bool { return false }
func (f *fakeClient) Status() string       { return "connected" }
func (f *fakeClient) Close()               { f.connected = false }

type fakeDialer struct {
	client Client
}

func (d *fakeDialer) Dial(context.Context, *entities.SavedConnection) (Client, error) {
	return d.client, nil
}

func (d *fakeDialer) TestConnection(
	context.Context,
	*entities.TestConnectionRequest,
) (*entities.TestConnectionResult, error) {
	return nil, nil //nolint:nilnil // unused by this test
}

func newTestPool(dialer Dialer) *Pool {
	return NewPool(dialer, func(context.Context, string) (*entities.SavedConnection, error) {
		return &entities.SavedConnection{}, nil
	})
}

// add puts c into the pool as a dial does.
func (p *Pool) add(connectionID string, c Client) {
	p.clients[connectionID] = &poolEntry{Client: c, gone: make(chan struct{})}
}

func closed(ch <-chan struct{}) bool {
	select {
	case <-ch:
		return true
	default:
		return false
	}
}

// TestPool_GoneFollowsOneClient checks that the channel closes with the client it was given for, and with no other.
func TestPool_GoneFollowsOneClient(t *testing.T) {
	t.Parallel()
	pool := newTestPool(&countingDialer{})
	dead := &fakeClient{}
	pool.add("c1", dead)
	old := pool.clients["c1"].gone

	replaced, err := pool.Gone(t.Context(), "c1")
	if err != nil {
		t.Fatalf("Gone() error = %v", err)
	}
	if !closed(old) || closed(replaced) {
		t.Fatalf("the dead client is gone: %v, the one that replaced it: %v; want true, false", closed(old), closed(replaced))
	}
	c, err := pool.Client(t.Context(), "c1")
	if err != nil {
		t.Fatalf("Client() error = %v", err)
	}

	pool.Disconnect("other")
	if closed(replaced) {
		t.Fatal("the disconnect of another connection counts")
	}
	pool.Disconnect("c1")
	if !closed(replaced) || c.IsConnected() {
		t.Fatal("a disconnected client is closed and gone")
	}

	last, err := pool.Gone(t.Context(), "c1")
	if err != nil {
		t.Fatalf("Gone() error = %v", err)
	}
	pool.Close()
	if !closed(last) {
		t.Fatal("a closed pool keeps no client")
	}
}

// heldDialer dials once release is closed; with stop, a dial lasts until it is canceled.
type heldDialer struct {
	countingDialer
	dialing chan struct{}
	release chan struct{}
	stop    bool
}

func (d *heldDialer) Dial(ctx context.Context, saved *entities.SavedConnection) (Client, error) {
	close(d.dialing)
	if d.stop {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	<-d.release
	return d.countingDialer.Dial(ctx, saved)
}

// TestPool_CloseLeavesNoClientBehind closes the pool during a dial that succeeds after that, and one that waits.
func TestPool_CloseLeavesNoClientBehind(t *testing.T) {
	t.Parallel()
	for name, waits := range map[string]bool{"a dial that succeeds late": false, "a dial that would wait on": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			dialer := &heldDialer{dialing: make(chan struct{}), release: make(chan struct{}), stop: waits}
			pool := newTestPool(dialer)
			result := make(chan error, 1)
			go func() {
				_, err := pool.Client(t.Context(), "c1")
				result <- err
			}()
			<-dialer.dialing

			pool.Close()
			close(dialer.release)

			select {
			case err := <-result:
				if err == nil {
					t.Error("the closed pool handed out a client")
				}
			case <-time.After(5 * time.Second):
				t.Fatal("the dial goes on")
			}
			for _, c := range dialer.dials {
				if c.connected {
					t.Error("a client nobody closes")
				}
			}
			if _, ok := pool.Pooled("c1"); ok {
				t.Error("the closed pool holds a client")
			}
			if _, err := pool.Client(t.Context(), "c2"); !errors.Is(err, errs.ErrNATSConnectionClosed) {
				t.Errorf("Client() after Close = %v, want ErrNATSConnectionClosed", err)
			}
		})
	}
}

// blockingDeadClient is a dead client whose first Status call waits, so a caller can be held right before it
// drops the client.
type blockingDeadClient struct {
	fakeClient
	held    atomic.Bool
	entered chan struct{}
	release chan struct{}
}

func (c *blockingDeadClient) Status() string {
	if c.held.CompareAndSwap(false, true) {
		close(c.entered)
		<-c.release
	}
	return "closed"
}

type countingDialer struct {
	mu    sync.Mutex
	dials []*fakeClient
}

func (d *countingDialer) Dial(context.Context, *entities.SavedConnection) (Client, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	c := &fakeClient{connected: true}
	d.dials = append(d.dials, c)
	return c, nil
}

func (d *countingDialer) TestConnection(context.Context, *entities.TestConnectionRequest) (*entities.TestConnectionResult, error) {
	return nil, nil //nolint:nilnil // unused by this test
}

// TestPool_ALateCallerDoesNotDropTheFreshClient checks that a caller who saw the old dead client removes only that one.
func TestPool_ALateCallerDoesNotDropTheFreshClient(t *testing.T) {
	dialer := &countingDialer{}
	pool := NewPool(dialer, func(context.Context, string) (*entities.SavedConnection, error) {
		return &entities.SavedConnection{}, nil
	})
	dead := &blockingDeadClient{entered: make(chan struct{}), release: make(chan struct{})}
	pool.add("c1", dead)

	late := make(chan Client, 1)
	go func() {
		c, err := pool.Client(t.Context(), "c1")
		if err != nil {
			t.Errorf("late caller: %v", err)
		}
		late <- c
	}()
	<-dead.entered

	fresh, err := pool.Client(t.Context(), "c1")
	if err != nil {
		t.Fatalf("Client() error = %v", err)
	}
	close(dead.release)
	got := <-late

	if got != fresh {
		t.Errorf("late caller got %p, want the fresh client %p", got, fresh)
	}
	if !fresh.IsConnected() {
		t.Error("the fresh client was closed by a caller that saw the old dead one")
	}
	if n := len(dialer.dials); n != 1 {
		t.Errorf("dials = %d, want 1", n)
	}
}

// blockingCloseClient waits in Close until released, as a nats.go connection does while a reconnect attempt dials.
type blockingCloseClient struct {
	fakeClient
	closing chan struct{}
	release chan struct{}
}

func (c *blockingCloseClient) Close() {
	close(c.closing)
	<-c.release
}

// TestPool_ASlowCloseDoesNotHoldOtherConnections checks that closing one connection leaves the others usable.
func TestPool_ASlowCloseDoesNotHoldOtherConnections(t *testing.T) {
	t.Parallel()

	pool := NewPool(&fakeDialer{}, func(context.Context, string) (*entities.SavedConnection, error) {
		return &entities.SavedConnection{}, nil
	})
	slow := &blockingCloseClient{connected: true, closing: make(chan struct{}), release: make(chan struct{})}
	other := &fakeClient{connected: true}
	pool.add("a", slow)
	pool.add("b", other)

	go pool.Disconnect("a")
	<-slow.closing
	defer close(slow.release)

	got := make(chan Client, 1)
	go func() {
		c, _ := pool.Client(t.Context(), "b")
		got <- c
	}()
	select {
	case c := <-got:
		if c != other {
			t.Errorf("Client(b) = %p, want %p", c, other)
		}
	case <-time.After(time.Second):
		t.Fatal("closing connection a held the pool for connection b")
	}
}

// TestPool_ACallerThatLeavesDoesNotFailTheOthers cancels the call that started a dial while another call waits for it.
func TestPool_ACallerThatLeavesDoesNotFailTheOthers(t *testing.T) {
	t.Parallel()

	loading, proceed := make(chan struct{}), make(chan struct{})
	pool := NewPool(&fakeDialer{client: &fakeClient{connected: true}}, func(ctx context.Context, _ string) (*entities.SavedConnection, error) {
		close(loading)
		<-proceed
		return &entities.SavedConnection{}, ctx.Err()
	})

	first, leave := context.WithCancel(t.Context())
	firstDone := make(chan error, 1)
	go func() {
		_, err := pool.Client(first, "conn-1")
		firstDone <- err
	}()
	<-loading
	second := make(chan error, 1)
	go func() {
		_, err := pool.Client(t.Context(), "conn-1")
		second <- err
	}()
	leave()
	if err := <-firstDone; !errors.Is(err, context.Canceled) {
		t.Fatalf("the canceled caller got %v", err)
	}
	close(proceed)

	if err := <-second; err != nil {
		t.Fatalf("the waiting caller got %v", err)
	}
}
