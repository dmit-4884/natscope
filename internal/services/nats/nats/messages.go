// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package nats

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Publish sends a core NATS message and flushes it.
func (s *Service) Publish(
	ctx context.Context,
	connectionID string,
	subject string,
	data []byte,
	headers map[string][]string,
) error {
	c, err := s.client(ctx, connectionID)
	if err != nil {
		return err
	}
	return c.Publish(ctx, subject, data, headers)
}

// PublishToStream publishes a message to a JetStream stream.
func (s *Service) PublishToStream(
	ctx context.Context,
	connectionID string,
	subject string,
	data []byte,
	headers map[string][]string,
) (*entities.PubAck, error) {
	c, err := s.client(ctx, connectionID)
	if err != nil {
		return nil, err
	}
	return c.PublishToStream(ctx, subject, data, headers)
}

// Request sends a core NATS request and returns the first reply.
func (s *Service) Request(
	ctx context.Context,
	connectionID string,
	subject string,
	data []byte,
	headers map[string][]string,
) (*entities.Reply, error) {
	c, err := s.client(ctx, connectionID)
	if err != nil {
		return nil, err
	}
	return c.Request(ctx, subject, data, headers)
}
