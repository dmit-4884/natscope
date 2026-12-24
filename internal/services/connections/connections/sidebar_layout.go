// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package connections

import (
	"context"
	"errors"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// GetSidebarLayout returns the connection's sidebar layout, empty when none was
// saved.
func (s *Service) GetSidebarLayout(ctx context.Context, connectionID string) (*entities.SidebarLayout, error) {
	if err := s.requireConnection(ctx, connectionID); err != nil {
		return nil, err
	}
	layout, err := s.layouts.Get(ctx, connectionID)
	if errors.Is(err, errs.ErrSidebarLayoutNotFound) {
		return &entities.SidebarLayout{ConnectionID: connectionID}, nil
	}
	return layout, err
}

// UpdateSidebarLayout applies one change to the saved layout, so changes made elsewhere in the meantime stay.
func (s *Service) UpdateSidebarLayout(ctx context.Context, in *entities.SidebarLayoutUpdate) (*entities.SidebarLayout, error) {
	return s.layouts.Update(ctx, in.ConnectionID, func(existing *entities.SidebarLayout) {
		existing.Apply(in)
		existing.UpdatedAt = time.Now().UTC()
	})
}

// requireConnection returns errs.ErrSavedConnectionNotFound unless the
// connection is saved.
func (s *Service) requireConnection(ctx context.Context, connectionID string) error {
	ok, err := s.storage.Exists(ctx, connectionID)
	if err != nil {
		return err
	}
	if !ok {
		return errs.ErrSavedConnectionNotFound
	}
	return nil
}
