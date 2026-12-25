// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package nats

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/streamgraph"
)

// GetStreamRelations returns which streams source, mirror or republish into which.
func (s *Service) GetStreamRelations(ctx context.Context, connectionID string) (*entities.StreamRelations, error) {
	c, err := s.pool.Client(ctx, connectionID)
	if err != nil {
		return nil, err
	}
	streams, err := c.ListStreamTopology(ctx)
	if err != nil {
		return nil, err
	}
	return streamgraph.Build(streams), nil
}
