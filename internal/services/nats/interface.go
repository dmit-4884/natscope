// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package nats

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// ClientAs gives the live client of a connection in one of its roles, dialing first when there is none. The role is all a
// consumer sees: with ClientAs[natsclient.StreamReader] it cannot write. Get the client once per request and do not keep
// it: a connection may be edited, and its client is closed then.
type ClientAs[Role any] func(ctx context.Context, connectionID string) (Role, error)

// ConnectionManager manages the lifecycle and health of NATS connections.
// Thread-safe; connection IDs are SavedConnection.Id, connected lazily via
// getConnection.
type ConnectionManager interface {
	// DisconnectFromPool drops a live connection from the pool (on
	// saved-connection update/delete).
	DisconnectFromPool(connectionID string)

	// EnsureWritable returns errs.ErrConnectionReadOnly for a read-only connection.
	EnsureWritable(ctx context.Context, connectionID string) error

	// GetConnectionHealth returns health (RTT + state) for a connection.
	GetConnectionHealth(ctx context.Context, connectionID string) (*entities.ConnectionHealth, error)

	// TestConnection probes a connection without saving it, returning info +
	// diagnostics.
	TestConnection(ctx context.Context, in *entities.TestConnectionRequest) (*entities.TestConnectionResult, error)
}

// RelationsReader tells how the streams of a connection feed each other.
type RelationsReader interface {
	// GetStreamRelations returns which streams source, mirror or republish into which.
	GetStreamRelations(ctx context.Context, connectionID string) (*entities.StreamRelations, error)
}

// Subscriber creates live subscriptions over core NATS and tells how their connection is.
type Subscriber interface {
	// Subscribe creates a Core NATS subscription for live streaming.
	Subscribe(
		ctx context.Context,
		connectionID string,
		subject string,
		handler entities.MessageHandler,
		onDenied func(error),
	) (entities.Subscription, error)

	// ConnectionGone returns a channel that closes once the live connection for connectionID, made if there is none, is
	// closed or replaced, and the subscriptions over it with it.
	ConnectionGone(ctx context.Context, connectionID string) (<-chan struct{}, error)

	// LinkDown reports whether the pooled connection for connectionID has lost its server.
	LinkDown(connectionID string) bool

	// Reconnects counts how often the pooled connection for connectionID came back after it had lost its server.
	Reconnects(connectionID string) uint64
}
