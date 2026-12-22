// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"cmp"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/settings/sqlite/sqlcgen"
)

func toSettings(r sqlcgen.SettingsRow) *entities.UserSettings {
	return &entities.UserSettings{
		Id:        entities.UserSettingsID,
		CreatedAt: time.UnixMilli(r.CreatedAt).UTC(),
		UpdatedAt: time.UnixMilli(r.UpdatedAt).UTC(),
		Messages: nilIfZero(entities.MessageSettings{
			FetchMethod:           r.FetchMethod,
			DefaultPageSize:       r.DefaultPageSize,
			DefaultDirection:      r.DefaultDirection,
			MaxPayloadBytesInList: r.MaxPayloadBytesInList,
			DefaultExportFormat:   r.DefaultExportFormat,
			ExportRangeLimit:      r.ExportRangeLimit,
			DetectTypes:           r.DetectTypes,
		}),
		Live: nilIfZero(entities.LiveSettings{
			SubscriptionMode: r.SubscriptionMode,
			MaxDisplayRate:   r.MaxDisplayRate,
		}),
		Display: nilIfZero(entities.DisplaySettings{
			Density:           r.Density,
			DefaultViewMode:   r.DefaultViewMode,
			PayloadPreviewLen: r.PayloadPreviewLen,
			TimestampFormat:   r.TimestampFormat,
			JsonIndentSize:    r.JsonIndentSize,
			AutoScrollLive:    r.AutoScrollLive,
		}),
		Publish: nilIfZero(entities.PublishSettings{
			PublishTimeoutSec: r.PublishTimeoutSec,
		}),
		Behavior: nilIfZero(entities.BehaviorSettings{
			ConfirmDeleteConsumer: r.ConfirmDeleteConsumer,
			ConfirmDeleteMessage:  r.ConfirmDeleteMessage,
			ConfirmDeleteKvKey:    r.ConfirmDeleteKvKey,
			ConfirmDeleteObject:   r.ConfirmDeleteObject,
			ConfirmPurgeKvHistory: r.ConfirmPurgeKvHistory,
			SecureDeleteDefault:   r.SecureDeleteDefault,
		}),
	}
}

func fromSettings(s *entities.UserSettings) sqlcgen.PutSettingsParams {
	messages := cmp.Or(s.Messages, &entities.MessageSettings{})
	live := cmp.Or(s.Live, &entities.LiveSettings{})
	display := cmp.Or(s.Display, &entities.DisplaySettings{})
	publish := cmp.Or(s.Publish, &entities.PublishSettings{})
	behavior := cmp.Or(s.Behavior, &entities.BehaviorSettings{})

	return sqlcgen.PutSettingsParams{
		FetchMethod:           messages.FetchMethod,
		DefaultPageSize:       messages.DefaultPageSize,
		DefaultDirection:      messages.DefaultDirection,
		MaxPayloadBytesInList: messages.MaxPayloadBytesInList,
		DefaultExportFormat:   messages.DefaultExportFormat,
		ExportRangeLimit:      messages.ExportRangeLimit,
		DetectTypes:           messages.DetectTypes,
		SubscriptionMode:      live.SubscriptionMode,
		MaxDisplayRate:        live.MaxDisplayRate,
		Density:               display.Density,
		DefaultViewMode:       display.DefaultViewMode,
		PayloadPreviewLen:     display.PayloadPreviewLen,
		TimestampFormat:       display.TimestampFormat,
		JsonIndentSize:        display.JsonIndentSize,
		AutoScrollLive:        display.AutoScrollLive,
		PublishTimeoutSec:     publish.PublishTimeoutSec,
		ConfirmDeleteConsumer: behavior.ConfirmDeleteConsumer,
		ConfirmDeleteMessage:  behavior.ConfirmDeleteMessage,
		ConfirmDeleteKvKey:    behavior.ConfirmDeleteKvKey,
		ConfirmDeleteObject:   behavior.ConfirmDeleteObject,
		ConfirmPurgeKvHistory: behavior.ConfirmPurgeKvHistory,
		SecureDeleteDefault:   behavior.SecureDeleteDefault,
		CreatedAt:             s.CreatedAt.UnixMilli(),
		UpdatedAt:             s.UpdatedAt.UnixMilli(),
	}
}

// nilIfZero returns nil for a group in which nothing is set.
func nilIfZero[T comparable](group T) *T {
	var unset T
	if group == unset {
		return nil
	}
	return &group
}
