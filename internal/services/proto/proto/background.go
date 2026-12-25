// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"sync"
	"time"

	"github.com/altessa-s/go-atlas-core/runtime/panics"
)

// stopTimeout is how long Stop waits for the work it has called off.
const stopTimeout = 5 * time.Second

// background is the work that outlives the call it came from. It ends with the service, and before the database closes.
type background struct {
	ctx    context.Context
	cancel context.CancelFunc

	mu    sync.Mutex
	tasks sync.WaitGroup
}

func newBackground() background {
	ctx, cancel := context.WithCancel(context.Background())
	return background{ctx: ctx, cancel: cancel}
}

// enter counts the caller among the work Stop waits for until it calls leave; ok is false once the service stops.
func (b *background) enter() (leave func(), ok bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.stopping() {
		return nil, false
	}
	b.tasks.Add(1)
	return b.tasks.Done, true
}

// run runs fn on its own; not at all once the service stops.
func (b *background) run(fn func(ctx context.Context)) {
	leave, ok := b.enter()
	if !ok {
		return
	}
	go func() {
		defer leave()
		defer panics.Handle(b.ctx)
		fn(b.ctx)
	}()
}

func (b *background) stopping() bool { return b.ctx.Err() != nil }

// finishing lets a build that was asked for run to its end when the caller leaves, as the page tells how it went to
// whoever comes back. Only the end of the service calls it off.
func (b *background) finishing(ctx context.Context) (context.Context, context.CancelFunc) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), buildTimeout)
	detach := context.AfterFunc(b.ctx, cancel)
	return ctx, func() {
		detach()
		cancel()
	}
}

// Stop calls off the builds that run and waits a moment for them, so that none of them meets a closed database.
func (s *Service) Stop(ctx context.Context) {
	b := &s.background
	b.mu.Lock()
	b.cancel()
	b.mu.Unlock()

	done := make(chan struct{})
	go func() {
		b.tasks.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-ctx.Done():
	case <-time.After(stopTimeout):
		s.logger.WarnContext(ctx, "a build of a proto source still runs, stopping without it")
	}
}
