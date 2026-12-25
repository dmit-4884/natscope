// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsclient

import (
	"context"
	"fmt"
	"log/slog"
	"sync"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	"golang.org/x/sync/singleflight"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	slogx "github.com/altessa-s/go-slogx"
)

// maxStaleDials bounds the re-dials when connections keep being disconnected mid-dial.
const maxStaleDials = 3

// ConfigSource resolves a connection ID to its saved configuration. The pool
// stays storage-agnostic: the caller decides where configurations live and
// passes a resolver here.
type ConfigSource func(ctx context.Context, id string) (*entities.SavedConnection, error)

// Pool is an in-memory registry of live clients keyed by connection ID. It
// dials lazily through the Dialer on first use, deduplicates concurrent
// connects, and drops dead connections so they are re-dialed on next access.
type Pool struct {
	mu    sync.RWMutex
	group singleflight.Group

	clients map[string]*poolEntry
	gens    map[string]uint64
	dialer  Dialer
	source  ConfigSource
	logger  *slog.Logger

	// closing ends with Close, and the dials in flight with it.
	closing context.Context //nolint:containedctx // it spans every call
	stop    context.CancelFunc
}

// poolEntry is a client in the pool; gone closes once it has left.
type poolEntry struct {
	Client
	gone chan struct{}
}

// NewPool creates a pool dialing via dialer with configurations resolved
// through source.
func NewPool(dialer Dialer, source ConfigSource) *Pool {
	closing, stop := context.WithCancel(context.Background())
	return &Pool{
		clients: make(map[string]*poolEntry),
		gens:    make(map[string]uint64),
		dialer:  dialer,
		source:  source,
		logger:  slog.Default().With(slogx.Module("natsclient:pool")),
		closing: closing,
		stop:    stop,
	}
}

// Client returns a live client for the ID, checking the in-memory pool first
// then loading the configuration and dialing; establishes it lazily if needed.
func (p *Pool) Client(ctx context.Context, connectionID string) (Client, error) {
	c, err := p.pooled(ctx, connectionID)
	if err != nil {
		return nil, err
	}
	return c.Client, nil
}

// Gone returns a channel that closes once the client that Client returns now has left the pool.
func (p *Pool) Gone(ctx context.Context, connectionID string) (<-chan struct{}, error) {
	c, err := p.pooled(ctx, connectionID)
	if err != nil {
		return nil, err
	}
	return c.gone, nil
}

func (p *Pool) pooled(ctx context.Context, connectionID string) (*poolEntry, error) {
	// Fast path: check the in-memory pool; the client is asked about its state outside the pool lock.
	p.mu.RLock()
	c, ok := p.clients[connectionID]
	p.mu.RUnlock()
	if ok {
		if c.IsConnected() {
			return c, nil
		}
		if c.IsReconnecting() {
			return nil, errs.ErrNATSConnectionClosed
		}

		p.logger.WarnContext(ctx, "NATS connection is dead, reconnecting",
			slogx.String("connection_id", connectionID),
			slogx.String("status", c.Status()))
		p.drop(connectionID, c)
	}

	// Slow path: singleflight dedups concurrent connects. DoChan + select-on-ctx
	// lets the caller bail on cancel while the dial, which other callers may wait
	// for, finishes in the background.
	ch := p.group.DoChan(connectionID, func() (any, error) {
		dialCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
		defer cancel()
		defer context.AfterFunc(p.closing, cancel)() //nolint:contextcheck // the dial ends with the pool, not with its caller
		return p.dial(dialCtx, connectionID)
	})

	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return nil, res.Err
		}
		c, ok := res.Val.(*poolEntry)
		if !ok {
			return nil, fmt.Errorf("%w: %T", errs.ErrUnexpectedSingleflightType, res.Val)
		}
		return c, nil
	}
}

// dial loads the configuration and dials, again when a Disconnect made the configuration it read stale.
func (p *Pool) dial(ctx context.Context, connectionID string) (*poolEntry, error) {
	for attempt := 1; ; attempt++ {
		if p.closing.Err() != nil {
			return nil, errs.ErrNATSConnectionClosed
		}
		p.mu.RLock()
		if c, ok := p.clients[connectionID]; ok {
			p.mu.RUnlock()
			return c, nil
		}
		gen := p.gens[connectionID]
		p.mu.RUnlock()

		saved, err := p.source(ctx, connectionID)
		if err != nil {
			return nil, coreerrs.WrapOperation(err, "load connection config")
		}

		c, err := p.dialer.Dial(ctx, saved)
		if err != nil {
			return nil, err
		}
		if saved.ReadOnly {
			c = newReadOnlyClient(c)
		}

		p.mu.Lock()
		if p.gens[connectionID] == gen && p.closing.Err() == nil {
			pooled := &poolEntry{Client: c, gone: make(chan struct{})}
			p.clients[connectionID] = pooled
			p.mu.Unlock()
			return pooled, nil
		}
		p.mu.Unlock()
		c.Close()

		if attempt == maxStaleDials {
			return nil, errs.ErrNATSConnectionClosed
		}
	}
}

// Pooled returns the client registered for the ID, whatever its connection state, without dialing.
func (p *Pool) Pooled(connectionID string) (Client, bool) {
	p.mu.RLock()
	defer p.mu.RUnlock()

	if c, ok := p.clients[connectionID]; ok {
		return c.Client, true
	}
	return nil, false
}

// Disconnect closes and removes a live client. A dial in flight is discarded too, as it read the configuration this
// disconnect makes stale.
func (p *Pool) Disconnect(connectionID string) {
	p.mu.Lock()
	p.gens[connectionID]++
	c, ok := p.clients[connectionID]
	if !ok {
		p.mu.Unlock()
		return
	}
	p.removeLocked(connectionID, c)
}

// drop removes dead, a client found dead, unless another caller already replaced it.
func (p *Pool) drop(connectionID string, dead *poolEntry) {
	p.mu.Lock()
	if p.clients[connectionID] != dead {
		p.mu.Unlock()
		return
	}
	p.removeLocked(connectionID, dead)
}

// removeLocked removes c, unlocks the pool and closes c.
func (p *Pool) removeLocked(connectionID string, c *poolEntry) {
	delete(p.clients, connectionID)
	p.mu.Unlock()
	c.Close()
	close(c.gone)

	p.logger.Info("disconnected from NATS pool",
		slogx.String("connection_id", connectionID))
}

// Close closes all clients and refuses new ones.
func (p *Pool) Close() {
	p.mu.Lock()
	p.stop()
	clients := p.clients
	p.clients = make(map[string]*poolEntry)
	p.mu.Unlock()

	for _, c := range clients {
		c.Close()
		close(c.gone)
	}
	p.logger.Debug("closed all NATS connections")
}
