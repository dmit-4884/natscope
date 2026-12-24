// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"slices"
	"sync"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// maxBrowserSlots is how many live calls one browser may hold. Browsers open six connections to an address over
// HTTP/1.1, and a live call keeps one busy; two stay free, so pages always open.
const maxBrowserSlots = 4

// placeWait is how long a call waits for a place: a tab that changes its filter comes again before natscope has noticed
// that it left.
const placeWait = 500 * time.Millisecond

// slots counts the live calls of every browser.
type slots struct {
	mu    sync.Mutex
	taken map[string][]*slot // oldest first
	// freed closes when a call gives its place back.
	freed chan struct{}
}

// slot is the place of one live call.
type slot struct {
	// lost closes when another call of the browser takes the place.
	lost chan struct{}
}

func newSlots() *slots {
	return &slots{taken: make(map[string][]*slot), freed: make(chan struct{})}
}

// acquire takes a place for a live call of browser until release; errs.ErrLiveTooMany when it has none left. A call
// without a browser needs no place.
func (s *slots) acquire(ctx context.Context, browser *entities.LiveBrowser) (_ *slot, release func(), err error) {
	mine := &slot{lost: make(chan struct{})}
	if browser == nil {
		return mine, func() {}, nil
	}
	timeout := time.NewTimer(placeWait)
	defer timeout.Stop()
	for {
		freed := s.take(browser, mine)
		if freed == nil {
			return mine, func() { s.release(browser.ID, mine) }, nil
		}
		select {
		case <-freed:
		case <-timeout.C:
			return nil, nil, errs.ErrLiveTooMany
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		}
	}
}

// take puts mine among the calls of browser, or returns the channel that tells when it is worth trying again.
func (s *slots) take(browser *entities.LiveBrowser, mine *slot) (freed <-chan struct{}) {
	s.mu.Lock()
	defer s.mu.Unlock()
	taken := s.taken[browser.ID]
	if len(taken) >= maxBrowserSlots {
		if !browser.TakeOver {
			return s.freed
		}
		close(taken[0].lost)
		taken = slices.Delete(taken, 0, 1)
	}
	s.taken[browser.ID] = append(taken, mine)
	return nil
}

func (s *slots) release(browserID string, mine *slot) {
	s.mu.Lock()
	defer s.mu.Unlock()
	close(s.freed)
	s.freed = make(chan struct{})
	left := slices.DeleteFunc(s.taken[browserID], func(other *slot) bool { return other == mine })
	if len(left) == 0 {
		delete(s.taken, browserID)
		return
	}
	s.taken[browserID] = left
}
