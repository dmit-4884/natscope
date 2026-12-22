// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite_test

import (
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/storages/settings/sqlite"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
)

func TestUpdate_KeepsEveryField(t *testing.T) {
	t.Parallel()

	tests := map[string]func(*entities.UserSettings){
		"every group": func(s *entities.UserSettings) {
			s.Messages = &entities.MessageSettings{
				FetchMethod: new("batch"), DefaultPageSize: new(int32(50)), DefaultDirection: new("forward"),
				MaxPayloadBytesInList: new(int32(0)), DefaultExportFormat: new("ndjson"), ExportRangeLimit: new(int32(1000)),
				DetectTypes: new(false),
			}
			s.Live = &entities.LiveSettings{SubscriptionMode: new("ordered"), MaxDisplayRate: new(int32(30))}
			s.Display = &entities.DisplaySettings{
				Density: new("compact"), DefaultViewMode: new("json"), PayloadPreviewLen: new(int32(256)),
				TimestampFormat: new("iso"), JsonIndentSize: new(int32(2)), AutoScrollLive: new(true),
			}
			s.Publish = &entities.PublishSettings{PublishTimeoutSec: new(int32(15))}
			s.Behavior = &entities.BehaviorSettings{
				ConfirmDeleteConsumer: new(true), ConfirmDeleteMessage: new(false), ConfirmDeleteKvKey: new(true),
				ConfirmDeleteObject: new(false), ConfirmPurgeKvHistory: new(true), SecureDeleteDefault: new(false),
			}
		},
		"one group": func(s *entities.UserSettings) { s.Display = &entities.DisplaySettings{Density: new("comfortable")} },
		"no group":  func(*entities.UserSettings) {},
	}
	for name, mutate := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			storage := sqlite.New(storagetest.Open(t))
			saved, err := storage.Update(t.Context(), mutate)
			require.NoError(t, err)

			got, err := storage.Get(t.Context())
			require.NoError(t, err)
			assert.Equal(t, saved, got)
		})
	}
}

func TestUpdate_ConcurrentChangesAllStay(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))

	const writers = 20
	var group sync.WaitGroup
	for range writers {
		group.Go(func() {
			_, err := storage.Update(t.Context(), func(s *entities.UserSettings) {
				if s.Publish == nil {
					s.Publish = &entities.PublishSettings{PublishTimeoutSec: new(int32(0))}
				}
				*s.Publish.PublishTimeoutSec++
			})
			assert.NoError(t, err)
		})
	}
	group.Wait()

	got, err := storage.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, new(int32(writers)), got.Publish.PublishTimeoutSec)
}

func TestDelete(t *testing.T) {
	t.Parallel()
	storage := sqlite.New(storagetest.Open(t))
	require.ErrorIs(t, storage.Delete(t.Context()), errs.ErrSettingsNotFound)

	_, err := storage.Update(t.Context(), func(*entities.UserSettings) {})
	require.NoError(t, err)
	require.NoError(t, storage.Delete(t.Context()))

	_, err = storage.Get(t.Context())
	require.ErrorIs(t, err, errs.ErrSettingsNotFound)
}
