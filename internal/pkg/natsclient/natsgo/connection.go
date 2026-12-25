// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"maps"
	"strings"
	"time"

	"github.com/nats-io/nats.go"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"
	"github.com/dmit-4884/natscope/internal/pkg/natsurl"
)

// subscriptionWrapper wraps nats.Subscription to implement
// entities.Subscription.
type subscriptionWrapper struct {
	sub           *nats.Subscription
	stopObserving func()
	subject       string
	hiddenPrefix  string
}

func (w *subscriptionWrapper) Unsubscribe() error {
	if w.stopObserving != nil {
		w.stopObserving()
	}
	return w.sub.Unsubscribe()
}

func (w *subscriptionWrapper) Dropped() int {
	dropped, err := w.sub.Dropped()
	if err != nil {
		return 0
	}
	return dropped
}

func (w *subscriptionWrapper) Delivers(subject string) bool {
	if w.hiddenPrefix != "" && strings.HasPrefix(subject, w.hiddenPrefix) {
		return false
	}
	return natssubject.MatchSubject(w.subject, subject)
}

// Subscribe creates a Core NATS subscription for the given subject. Replies to this connection's own requests,
// under its inbox prefix, reach only a subject that names that prefix.
func (c *Client) Subscribe(
	_ context.Context,
	subject string,
	handler entities.MessageHandler,
	onDenied func(error),
) (entities.Subscription, error) {
	if err := validateNATSSubjectLength("subject", subject); err != nil {
		return nil, wrapErr(err)
	}

	var hiddenPrefix string
	if ownInbox := c.inboxPrefix(); !strings.HasPrefix(subject, ownInbox) {
		hiddenPrefix = ownInbox
	}
	natsHandler := func(msg *nats.Msg) {
		if hiddenPrefix != "" && strings.HasPrefix(msg.Subject, hiddenPrefix) {
			return
		}
		// Stamp the receive time at delivery, not at the later batch conversion.
		handler(&entities.NatsMessage{
			Subject:   msg.Subject,
			Data:      msg.Data,
			Header:    maps.Clone(msg.Header),
			Reply:     msg.Reply,
			Timestamp: time.Now(),
		})
	}

	var stop func()
	if onDenied != nil {
		refusal := PermissionViolation{Operation: violatedSubscription, Subject: subject}
		stop = c.permWatch.Observe(func(v PermissionViolation) bool { return v == refusal }, onDenied)
	}
	sub, err := c.conn.Subscribe(subject, natsHandler)
	if err != nil {
		if stop != nil {
			stop()
		}
		return nil, wrapErr(err)
	}

	return &subscriptionWrapper{sub: sub, stopObserving: stop, subject: subject, hiddenPrefix: hiddenPrefix}, nil
}

// Reconnects counts how often the connection came back after it had lost its server.
func (c *Client) Reconnects() uint64 { return c.conn.Stats().Reconnects }

// Health returns health status (RTT + state) for the connection. An open connection is up only if the server answers on it:
// a hung server or a cut network path leaves the socket open.
func (c *Client) Health(_ context.Context) (*entities.ConnectionHealth, error) {
	health := &entities.ConnectionHealth{Id: c.id}

	switch {
	case c.IsConnected():
		health.IsConnected = true
		health.Status = "connected"
		health.URL = natsurl.MaskURL(c.conn.ConnectedUrl())
		health.ServerVersion = c.conn.ConnectedServerVersion()

		rtt, err := c.ping()
		if err == nil {
			health.RTT = rtt.String()
		} else {
			health.Status = "not_responding"
			health.Error = err.Error()
		}
	case c.IsReconnecting():
		health.IsReconnecting = true
		health.Status = "reconnecting"
	default:
		health.Status = "disconnected"
	}

	return health, nil
}
