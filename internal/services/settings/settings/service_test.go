// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package settings

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"

	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
	settingsstorage "github.com/dmit-4884/natscope/internal/storages/settings"
	settingssqlite "github.com/dmit-4884/natscope/internal/storages/settings/sqlite"
)

func setupService(t *testing.T) settingssvc.Service {
	t.Helper()
	store := settingssqlite.New(storagetest.Open(t))
	return New(store)
}

func TestGet_NoSettings(t *testing.T) {
	t.Parallel()
	svc := setupService(t)

	result, err := svc.Get(t.Context())
	require.NoError(t, err)
	require.NotNil(t, result)
	assert.NotEmpty(t, result.Id)
	assert.Nil(t, result.Messages)
	assert.Nil(t, result.Live)
	assert.Nil(t, result.Display)
	assert.Nil(t, result.Publish)
}

func TestGet_ExistingSettings(t *testing.T) {
	t.Parallel()
	svc := setupService(t)

	// Save settings via Update first
	_, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Messages: &entities.MessageSettings{
			DefaultPageSize: new(int32(50)),
		},
	})
	require.NoError(t, err)

	result, err := svc.Get(t.Context())
	require.NoError(t, err)
	require.NotNil(t, result)
	require.NotNil(t, result.Messages)
	require.NotNil(t, result.Messages.DefaultPageSize)
	assert.Equal(t, int32(50), *result.Messages.DefaultPageSize)
}

func TestUpdate_CreateNew(t *testing.T) {
	t.Parallel()
	svc := setupService(t)

	result, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Messages: &entities.MessageSettings{
			FetchMethod:     new("direct"),
			DefaultPageSize: new(int32(25)),
		},
	})

	require.NoError(t, err)
	require.NotNil(t, result)
	assert.NotEmpty(t, result.Id)
	require.NotNil(t, result.Messages)
	assert.Equal(t, "direct", *result.Messages.FetchMethod)
	assert.Equal(t, int32(25), *result.Messages.DefaultPageSize)
}

func TestUpdate_PartialUpdate(t *testing.T) {
	t.Parallel()
	svc := setupService(t)

	// Create initial settings with Messages and Live
	_, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Messages: &entities.MessageSettings{
			FetchMethod:     new("direct"),
			DefaultPageSize: new(int32(25)),
		},
		Live: &entities.LiveSettings{
			MaxDisplayRate: new(int32(5)),
		},
	})
	require.NoError(t, err)

	// Update only Messages.DefaultPageSize
	result, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Messages: &entities.MessageSettings{
			DefaultPageSize: new(int32(100)),
		},
	})
	require.NoError(t, err)
	require.NotNil(t, result)

	// Messages.DefaultPageSize updated
	require.NotNil(t, result.Messages)
	require.NotNil(t, result.Messages.DefaultPageSize)
	assert.Equal(t, int32(100), *result.Messages.DefaultPageSize)

	// Messages.FetchMethod preserved (IgnoreNilValues)
	require.NotNil(t, result.Messages.FetchMethod)
	assert.Equal(t, "direct", *result.Messages.FetchMethod)

	// Live settings untouched
	require.NotNil(t, result.Live)
	require.NotNil(t, result.Live.MaxDisplayRate)
	assert.Equal(t, int32(5), *result.Live.MaxDisplayRate)
}

func TestUpdate_MultipleGroups(t *testing.T) {
	t.Parallel()
	svc := setupService(t)

	result, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Messages: &entities.MessageSettings{
			DefaultPageSize: new(int32(50)),
		},
		Live: &entities.LiveSettings{
			MaxDisplayRate: new(int32(100)),
		},
	})

	require.NoError(t, err)
	require.NotNil(t, result)
	require.NotNil(t, result.Messages)
	assert.Equal(t, int32(50), *result.Messages.DefaultPageSize)
	require.NotNil(t, result.Live)
	assert.Equal(t, int32(100), *result.Live.MaxDisplayRate)
}

func TestUpdate_BehaviorPartialUpdate(t *testing.T) {
	t.Parallel()
	svc := setupService(t)

	// Seed a Messages section plus one behavior toggle.
	_, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Messages: &entities.MessageSettings{
			FetchMethod: new("direct"),
		},
		Behavior: &entities.BehaviorSettings{
			ConfirmDeleteConsumer: new(false),
		},
	})
	require.NoError(t, err)

	// Update only a different behavior toggle.
	result, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Behavior: &entities.BehaviorSettings{
			ConfirmDeleteMessage: new(false),
			SecureDeleteDefault:  new(true),
		},
	})
	require.NoError(t, err)
	require.NotNil(t, result)

	// New toggles applied.
	require.NotNil(t, result.Behavior)
	require.NotNil(t, result.Behavior.ConfirmDeleteMessage)
	assert.False(t, *result.Behavior.ConfirmDeleteMessage)
	require.NotNil(t, result.Behavior.SecureDeleteDefault)
	assert.True(t, *result.Behavior.SecureDeleteDefault)

	// Previously-set behavior toggle preserved (IgnoreNilValues).
	require.NotNil(t, result.Behavior.ConfirmDeleteConsumer)
	assert.False(t, *result.Behavior.ConfirmDeleteConsumer)

	// Sibling Messages section untouched.
	require.NotNil(t, result.Messages)
	require.NotNil(t, result.Messages.FetchMethod)
	assert.Equal(t, "direct", *result.Messages.FetchMethod)

	// Behavior toggles left unset stay nil (tri-state default = confirm).
	assert.Nil(t, result.Behavior.ConfirmDeleteKvKey)
	assert.Nil(t, result.Behavior.ConfirmDeleteObject)
	assert.Nil(t, result.Behavior.ConfirmPurgeKvHistory)
}

func TestImport_LeavesNothingOfThePreviousSettings(t *testing.T) {
	t.Parallel()
	svc := setupService(t)
	_, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{Messages: &entities.MessageSettings{DefaultPageSize: new(int32(50))}})
	require.NoError(t, err)
	next := entities.UserSettingsNew()
	next.Behavior = &entities.BehaviorSettings{ConfirmDeleteObject: new(false)}

	finish, err := svc.Import(t.Context(), next)
	require.NoError(t, err)
	before, err := svc.Get(t.Context())
	require.NoError(t, err)
	assert.NotNil(t, before.Messages, "the settings take effect after the commit")

	finish()
	got, err := svc.Get(t.Context())
	require.NoError(t, err)
	assert.Nil(t, got.Messages)
	assert.Equal(t, next.Behavior, got.Behavior)
}

func TestReset(t *testing.T) {
	t.Parallel()
	svc := setupService(t)

	// Save some settings
	_, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Messages: &entities.MessageSettings{
			DefaultPageSize: new(int32(50)),
		},
	})
	require.NoError(t, err)

	// Reset
	result, err := svc.Reset(t.Context())
	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Nil(t, result.Messages)
	assert.Nil(t, result.Live)
	assert.Nil(t, result.Display)
	assert.Nil(t, result.Publish)

	// Verify Get also returns defaults
	got, err := svc.Get(t.Context())
	require.NoError(t, err)
	assert.Nil(t, got.Messages)
	assert.Nil(t, got.Live)
}

func TestGet_CachedUntilUpdateOrReset(t *testing.T) {
	t.Parallel()
	svc := setupService(t)

	first, err := svc.Get(t.Context())
	require.NoError(t, err)
	again, err := svc.Get(t.Context())
	require.NoError(t, err)
	assert.Same(t, first, again, "repeated reads are served from memory")

	_, err = svc.Update(t.Context(), &entities.UserSettingsUpdate{
		Messages: &entities.MessageSettings{DefaultPageSize: new(int32(75))},
	})
	require.NoError(t, err)
	afterUpdate, err := svc.Get(t.Context())
	require.NoError(t, err)
	require.NotNil(t, afterUpdate.Messages)
	assert.Equal(t, int32(75), *afterUpdate.Messages.DefaultPageSize)

	_, err = svc.Reset(t.Context())
	require.NoError(t, err)
	afterReset, err := svc.Get(t.Context())
	require.NoError(t, err)
	assert.Nil(t, afterReset.Messages)
}

type unreadableStorage struct{ settingsstorage.Storage }

func (unreadableStorage) Get(context.Context) (*entities.UserSettings, error) {
	return nil, errors.New("disk")
}

func TestDetectsTypes(t *testing.T) {
	t.Parallel()
	svc := setupService(t)
	assert.True(t, svc.DetectsTypes(t.Context()), "on until somebody turns it off")

	_, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{Messages: &entities.MessageSettings{DetectTypes: new(false)}})
	require.NoError(t, err)
	assert.False(t, svc.DetectsTypes(t.Context()))

	assert.True(t, New(unreadableStorage{}).DetectsTypes(t.Context()), "settings that cannot be read hide no message")
}
