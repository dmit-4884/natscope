// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package settings

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Service manages settings; implementations must be thread-safe.
type Service interface {
	// Get returns settings. Returns default (empty) settings if none saved.
	Get(ctx context.Context) (*entities.UserSettings, error)

	// DetectsTypes tells whether unmapped payloads get auto-detected types; settings that cannot be read do not stop that.
	DetectsTypes(ctx context.Context) bool

	// Update partially updates settings (creates if not exists).
	Update(ctx context.Context, in *entities.UserSettingsUpdate) (*entities.UserSettings, error)

	// Import makes in the settings, in the transaction on ctx. finish makes them take effect; call it after the commit.
	Import(ctx context.Context, in *entities.UserSettings) (finish func(), err error)

	// Reset deletes settings, returning default (empty) settings.
	Reset(ctx context.Context) (*entities.UserSettings, error)
}
