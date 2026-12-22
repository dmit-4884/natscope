// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package settings is the storage contract for user settings.
package settings

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps the user settings.
type Storage interface {
	// Get returns the settings; errs.ErrSettingsNotFound when nobody changed them.
	Get(ctx context.Context) (*entities.UserSettings, error)

	// Update applies mutate to the settings, or to fresh ones when nobody changed them, in one transaction.
	Update(ctx context.Context, mutate func(existing *entities.UserSettings)) (*entities.UserSettings, error)

	// Delete removes the settings; errs.ErrSettingsNotFound when nobody changed them.
	Delete(ctx context.Context) error
}
