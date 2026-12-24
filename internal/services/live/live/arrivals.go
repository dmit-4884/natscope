// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"sync"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
)

const (
	// maxArrivalBytes bounds the messages waiting to be passed on, arrivalOverhead is what one takes besides its payload.
	maxArrivalBytes = 32 << 20
	arrivalOverhead = 512
)

// arrivals holds what came over core NATS until the session takes it. Core NATS keeps no copy, so what finds no room is
// lost; it leaves a gap in its place.
type arrivals struct {
	reconnects func() uint64
	wake       chan struct{}

	mu    sync.Mutex
	items []item
	bytes int

	// lastUp is when the connection was last seen up, before its reconnects-th return.
	lastUp    time.Time
	returns   uint64
	lostSoFar int
}

func newArrivals(reconnects func() uint64) *arrivals {
	return &arrivals{reconnects: reconnects, returns: reconnects(), lastUp: time.Now(), wake: make(chan struct{}, 1)}
}

func (a *arrivals) add(msg *entities.NatsMessage) {
	a.mu.Lock()
	a.noteReturnLocked()
	if size := len(msg.Data) + arrivalOverhead; a.bytes == 0 || a.bytes+size <= maxArrivalBytes {
		a.bytes += size
		a.items = append(a.items, item{message: msg})
	} else {
		a.loseLocked(1)
	}
	a.mu.Unlock()
	a.signal()
}

func (a *arrivals) signal() {
	select {
	case a.wake <- struct{}{}:
	default:
	}
}

func (a *arrivals) loseLocked(count uint64) {
	if n := len(a.items); n > 0 && a.items[n-1].gap != nil && a.items[n-1].gap.Reason == entities.LiveGapOverflow {
		a.items[n-1].gap.Count += count
		return
	}
	a.items = append(a.items, item{gap: &entities.LiveGap{Reason: entities.LiveGapOverflow, Count: count}})
}

// noteReturnLocked leaves a gap once the connection is back: nobody knows what was published while it was down.
func (a *arrivals) noteReturnLocked() {
	returns := a.reconnects()
	if returns == a.returns {
		return
	}
	a.returns = returns
	since, until := a.lastUp, time.Now()
	a.lastUp = until
	a.items = append(a.items, item{gap: &entities.LiveGap{Reason: entities.LiveGapDisconnected, Since: &since, Until: &until}})
}

// check looks at the connection between the messages. dropped is how many messages the NATS client has dropped so far.
func (a *arrivals) check(down bool, dropped int) {
	a.mu.Lock()
	a.noteReturnLocked()
	if !down {
		a.lastUp = time.Now()
	}
	if dropped > a.lostSoFar {
		a.loseLocked(uint64(dropped - a.lostSoFar))
		a.lostSoFar = dropped
	}
	waiting := len(a.items) > 0
	a.mu.Unlock()
	if waiting {
		a.signal()
	}
}

// take hands over what waits. Its messages keep their room until passed says that they are gone.
func (a *arrivals) take() []item {
	a.mu.Lock()
	defer a.mu.Unlock()
	items := a.items
	a.items = nil
	return items
}

func (a *arrivals) passed(msg *entities.NatsMessage) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.bytes -= len(msg.Data) + arrivalOverhead
}

// passOn sends everything to out until ctx ends.
func (a *arrivals) passOn(ctx context.Context, out chan<- item) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-a.wake:
		}
		items := a.take()
		for i, it := range items {
			items[i] = item{}
			select {
			case <-ctx.Done():
				return
			case out <- it:
			}
			if it.message != nil {
				a.passed(it.message)
			}
		}
	}
}
