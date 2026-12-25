// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package nats

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"

	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	connectionsstorage "github.com/dmit-4884/natscope/internal/storages/connections"
)

// Service keeps the pool of live connections and what is known of them. The operations of NATS are the client's: see [As].
type Service struct {
	pool *natsclient.Pool

	// dialer serves ad-hoc dials that bypass the pool (TestConnection).
	dialer natsclient.Dialer
}

// New creates a new NATS service backed by the given dialer and connection
// storage. Connections are established lazily on first use; the storage stays
// a service-layer dependency and reaches the pool only as a config resolver.
func New(dialer natsclient.Dialer, connStore connectionsstorage.Storage) *Service {
	source := func(ctx context.Context, id string) (*entities.SavedConnection, error) {
		conn, err := connStore.Get(ctx, id)
		if err == nil && conn.SecretsMissing {
			return nil, errs.ErrConnectionSecretsMissing
		}
		return conn, err
	}
	return &Service{
		pool:   natsclient.NewPool(dialer, source),
		dialer: dialer,
	}
}

// As gives the clients of s in the role that narrow picks, such as func(c natsclient.Client) natsclient.KVReader { return c }.
// It is the only way from the pool to a consumer, so what the pool puts around a client holds for every role.
func As[Role any](s *Service, narrow func(natsclient.Client) Role) natssvc.ClientAs[Role] {
	return func(ctx context.Context, connectionID string) (Role, error) {
		c, err := s.pool.Client(ctx, connectionID)
		if err != nil {
			var none Role
			return none, err
		}
		return narrow(c), nil
	}
}

// DisconnectFromPool closes and removes a live connection from the in-memory
// pool.
func (s *Service) DisconnectFromPool(connectionID string) {
	s.pool.Disconnect(connectionID)
}

// Close closes all connections and clears the pool.
func (s *Service) Close() {
	s.pool.Close()
}

var (
	_ natssvc.ConnectionManager = (*Service)(nil)
	_ natssvc.RelationsReader   = (*Service)(nil)
	_ natssvc.LinkWatcher       = (*Service)(nil)
)
