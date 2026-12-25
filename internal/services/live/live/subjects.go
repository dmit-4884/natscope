// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/altessa-s/go-atlas-core/runtime/panics"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"
)

const (
	liveErrSubscribeTargetFailed     = "SUBSCRIBE_TARGET_FAILED"
	liveErrSubscribePermissionDenied = "SUBSCRIBE_PERMISSION_DENIED"
)

// A copy of a message that an earlier subject may also deliver waits up to holdTimeout to learn whether that subject
// delivers it; at most maxHeldMessages copies and maxHeldBytes of payload wait at once, the rest are shown.
const (
	holdTimeout     = time.Second
	maxHeldMessages = 1000
	maxHeldBytes    = 4 << 20
)

// listener receives the messages of several core NATS subjects. A message that several of them match is delivered by the
// first one that takes it.
type listener struct {
	arrivals *arrivals
	exclude  []string
	denials  chan *entities.LiveError
	targets  []coreTarget

	silentMu       sync.RWMutex
	silentSubjects map[string]struct{}
	// liveSubjects are the subjects whose subscription has delivered, so the server did not refuse it.
	liveSubjects map[string]struct{}
	// held are copies waiting to learn whether an earlier subject delivers them.
	held      []*heldMessage
	heldBytes int
	ended     bool
}

// listen subscribes to the subjects of in. A subject that cannot be subscribed to is reported in denials as long as
// another one can.
func (s *Service) listen(ctx context.Context, connectionID string, in *entities.LiveSubjectsSource) (*listener, error) {
	l := &listener{
		arrivals:       newArrivals(func() uint64 { return s.natsService.Reconnects(connectionID) }),
		exclude:        in.Exclude,
		denials:        make(chan *entities.LiveError, len(in.Subjects)),
		silentSubjects: make(map[string]struct{}),
		liveSubjects:   make(map[string]struct{}),
	}
	seen := make(map[string]bool, len(in.Subjects))
	var lastErr error
	for _, subject := range in.Subjects {
		if seen[subject] {
			continue
		}
		seen[subject] = true
		earlier := slices.Clone(l.targets)
		sub, err := s.natsService.Subscribe(ctx, connectionID, subject, func(msg *entities.NatsMessage) {
			l.markLive(subject)
			l.route(ctx, earlier, msg, func(msg *entities.NatsMessage) { l.accept(subject, msg) })
		}, func(err error) { l.reportDenied(subject, err) })
		if err != nil {
			l.reportDenied(subject, err)
			lastErr = fmt.Errorf("subject %q: %w", subject, err)
			continue
		}
		l.targets = append(l.targets, coreTarget{subject: subject, sub: sub})
	}
	if len(l.targets) == 0 {
		return nil, lastErr
	}
	return l, nil
}

// close ends the subscriptions and drops what is still held.
func (l *listener) close() {
	for _, target := range l.targets {
		_ = target.sub.Unsubscribe() //nolint:errcheck // best-effort teardown; the connection may be gone
	}
	l.endHolding()
}

// dropped counts the messages the NATS client had to drop.
func (l *listener) dropped() (count int) {
	for _, target := range l.targets {
		count += target.sub.Dropped()
	}
	return count
}

// accept queues a message. Internal subjects pass only when the subject listened on names an internal namespace; muted
// ones never reach the counters or the queue.
func (l *listener) accept(subject string, msg *entities.NatsMessage) {
	if !takesInternal(subject, msg.Subject) ||
		slices.ContainsFunc(l.exclude, func(pattern string) bool { return natssubject.MatchSubject(pattern, msg.Subject) }) {
		return
	}
	l.arrivals.add(msg)
}

func takesInternal(pattern, subject string) bool {
	return !natssubject.IsInternalSubject(subject) || natssubject.IsInternalSubject(pattern)
}

// markLive records that subject's subscription delivers.
func (l *listener) markLive(subject string) {
	l.silentMu.RLock()
	_, known := l.liveSubjects[subject]
	l.silentMu.RUnlock()
	if known {
		return
	}
	l.silentMu.Lock()
	l.liveSubjects[subject] = struct{}{}
	shown := l.settleLocked()
	l.silentMu.Unlock()
	deliverHeld(shown)
}

func (l *listener) reportDenied(subject string, err error) {
	l.silentMu.Lock()
	if _, seen := l.silentSubjects[subject]; seen {
		l.silentMu.Unlock()
		return
	}
	l.silentSubjects[subject] = struct{}{}
	shown := l.settleLocked()
	l.silentMu.Unlock()
	deliverHeld(shown)
	l.denials <- liveErrorFor(subject, err) // room for every subject
}

func liveErrorFor(subject string, err error) *entities.LiveError {
	if permErr, ok := errors.AsType[*errs.NATSPermissionError](err); ok {
		return &entities.LiveError{
			Code:    liveErrSubscribePermissionDenied,
			Message: permErr.Error(),
			Access: &entities.AccessCheck{
				Status:    entities.AccessDenied,
				Operation: permErr.Operation,
				Subject:   permErr.Subject,
			},
		}
	}
	return &entities.LiveError{Code: liveErrSubscribeTargetFailed, Message: fmt.Sprintf("subject %q: %v", subject, err)}
}

// coreTarget is a core subscription listed before others in a session; it takes the messages it delivers.
type coreTarget struct {
	subject string
	sub     entities.Subscription
}

// coverage says whether an earlier subject takes a message.
type coverage int

const (
	// coverageNone means no earlier subject delivers the message.
	coverageNone coverage = iota
	// coverageTaken means an earlier subject that has proved live delivers the message.
	coverageTaken
	// coverageUnknown means an earlier subject delivers the message but may still be refused.
	coverageUnknown
)

// heldMessage is a copy waiting for the earlier subjects that may deliver it.
type heldMessage struct {
	msg     *entities.NatsMessage
	earlier []coreTarget
	deliver entities.MessageHandler
	timer   *time.Timer
}

// coverageLocked reports how the earlier subjects take subject; the caller holds silentMu.
func (l *listener) coverageLocked(earlier []coreTarget, subject string) coverage {
	result := coverageNone
	for _, e := range earlier {
		if !e.sub.Delivers(subject) || !takesInternal(e.subject, subject) {
			continue
		}
		if _, silent := l.silentSubjects[e.subject]; silent {
			continue
		}
		if _, live := l.liveSubjects[e.subject]; live {
			return coverageTaken
		}
		result = coverageUnknown
	}
	return result
}

// route delivers a copy no earlier subject takes, drops one an earlier live subject takes, and holds one whose
// earlier subjects have not proved live or been refused yet.
func (l *listener) route(ctx context.Context, earlier []coreTarget, msg *entities.NatsMessage, deliver entities.MessageHandler) {
	l.silentMu.Lock()
	switch l.coverageLocked(earlier, msg.Subject) {
	case coverageTaken:
		l.silentMu.Unlock()
		return
	case coverageUnknown:
		if !l.ended && len(l.held) < maxHeldMessages && l.heldBytes+len(msg.Data) <= maxHeldBytes {
			held := &heldMessage{msg: msg, earlier: earlier, deliver: deliver}
			held.timer = time.AfterFunc(holdTimeout, func() {
				defer panics.Handle(ctx)
				l.release(held)
			})
			l.held = append(l.held, held)
			l.heldBytes += len(msg.Data)
			l.silentMu.Unlock()
			return
		}
	case coverageNone:
	}
	l.silentMu.Unlock()
	deliver(msg)
}

// settleLocked drops the held copies an earlier subject now takes and returns the ones none does; the caller
// holds silentMu and delivers what it returns after unlocking.
func (l *listener) settleLocked() []*heldMessage {
	var shown []*heldMessage
	l.held = slices.DeleteFunc(l.held, func(h *heldMessage) bool {
		switch l.coverageLocked(h.earlier, h.msg.Subject) {
		case coverageTaken:
		case coverageNone:
			shown = append(shown, h)
		case coverageUnknown:
			return false
		}
		h.timer.Stop()
		l.heldBytes -= len(h.msg.Data)
		return true
	})
	return shown
}

// release shows a held copy whose earlier subjects stayed silent past holdTimeout.
func (l *listener) release(held *heldMessage) {
	l.silentMu.Lock()
	at := slices.Index(l.held, held)
	if at < 0 || l.ended {
		l.silentMu.Unlock()
		return
	}
	l.held = slices.Delete(l.held, at, at+1)
	l.heldBytes -= len(held.msg.Data)
	l.silentMu.Unlock()
	held.deliver(held.msg)
}

// endHolding drops every held copy when the session ends.
func (l *listener) endHolding() {
	l.silentMu.Lock()
	defer l.silentMu.Unlock()
	l.ended = true
	for _, h := range l.held {
		h.timer.Stop()
	}
	l.held = nil
	l.heldBytes = 0
}

func deliverHeld(shown []*heldMessage) {
	for _, h := range shown {
		h.deliver(h.msg)
	}
}
