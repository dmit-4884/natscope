// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-convert"
)

// MessageSettings holds user preferences for message fetching. Concurrency
// now derives from runtime.NumCPU(), not a stored field.
type MessageSettings struct {
	FetchMethod      *string
	DefaultPageSize  *int32
	DefaultDirection *string

	// MaxPayloadBytesInList caps payload in list/live previews; nil = server
	// default (4 KB), 0 = unlimited; full payload via Get(sequence).
	MaxPayloadBytesInList *int32

	// DefaultExportFormat is "json"|"ndjson"|"csv" pre-selected in export dialog;
	// nil = "json".
	DefaultExportFormat *string

	// ExportRangeLimit caps full-range export size; client owns the ceiling.
	// Stored 0 normalizes to nil on Update since a range export needs a bound.
	ExportRangeLimit *int32

	// DetectTypes decodes unmapped binary payloads with the type they confidently match; nil means on.
	DetectTypes *bool
}

// DetectsTypes reports whether unmapped payloads get auto-detected types.
func (s *UserSettings) DetectsTypes() bool {
	return s == nil || s.Messages.DetectsTypes()
}

// DetectsTypes reports whether unmapped payloads get auto-detected types.
func (m *MessageSettings) DetectsTypes() bool {
	return m == nil || m.DetectTypes == nil || *m.DetectTypes
}

// DefaultMaxPayloadBytesInList server-side fallback, tuned small (4 KB) to
// keep list view snappy on multi-MB-message streams.
const DefaultMaxPayloadBytesInList int32 = 4 * 1024

// DefaultFetchMethod is the server-side fallback when neither the request nor
// the saved user settings pin one. "consumer" (ordered consumer with
// server-side filtering); the UI default mirrors this.
const DefaultFetchMethod = "consumer"

// LiveSettings holds user preferences for live subscriptions. SubscriptionMode
// picks Core NATS vs JetStream Ordered, for users lacking create_consumer.
type LiveSettings struct {
	SubscriptionMode *string
	MaxDisplayRate   *int32
}

// DisplaySettings holds user preferences for UI display.
type DisplaySettings struct {
	Density           *string
	DefaultViewMode   *string
	PayloadPreviewLen *int32
	TimestampFormat   *string
	JsonIndentSize    *int32
	AutoScrollLive    *bool
}

// PublishSettings holds user preferences for message publishing.
type PublishSettings struct {
	PublishTimeoutSec *int32
}

// BehaviorSettings holds confirm-toggles for destructive ops; Confirm* nil
// means ask (safe default). Irreversible-scale ops use type-to-confirm instead.
type BehaviorSettings struct {
	ConfirmDeleteConsumer *bool
	ConfirmDeleteMessage  *bool
	ConfirmDeleteKvKey    *bool
	ConfirmDeleteObject   *bool
	ConfirmPurgeKvHistory *bool
	SecureDeleteDefault   *bool
}

// UserSettings is the persisted per-user preference bag.
type UserSettings struct {
	BaseEntity
	Messages *MessageSettings
	Live     *LiveSettings
	Display  *DisplaySettings
	Publish  *PublishSettings
	Behavior *BehaviorSettings
}

// UserSettingsID is the fixed Id of the single UserSettings document.
const UserSettingsID = "user-settings"

// UserSettingsNew creates a UserSettings with fresh timestamps and the fixed UserSettingsID.
func UserSettingsNew(init ...func(*UserSettings)) *UserSettings {
	s := &UserSettings{
		BaseEntity: *New(),
	}
	s.Id = UserSettingsID
	if len(init) > 0 && init[0] != nil {
		init[0](s)
	}
	return s
}

// ApplyUpdate applies non-nil fields from req.
func (s *UserSettings) ApplyUpdate(req *UserSettingsUpdate) {
	if s == nil || req == nil {
		return
	}
	// Nested structs: merge whole sub-struct if provided.
	if req.Messages != nil {
		if s.Messages == nil {
			s.Messages = &MessageSettings{}
		}
		convert.Convert(req.Messages, s.Messages, convert.WithValueMode(convert.IgnoreNilValues))
		// Zero asks for the default: a range export always has a limit.
		if ptr.Unwrap(s.Messages.ExportRangeLimit) == 0 {
			s.Messages.ExportRangeLimit = nil
		}
	}
	if req.Live != nil {
		if s.Live == nil {
			s.Live = &LiveSettings{}
		}
		convert.Convert(req.Live, s.Live, convert.WithValueMode(convert.IgnoreNilValues))
	}
	if req.Display != nil {
		if s.Display == nil {
			s.Display = &DisplaySettings{}
		}
		convert.Convert(req.Display, s.Display, convert.WithValueMode(convert.IgnoreNilValues))
	}
	if req.Publish != nil {
		if s.Publish == nil {
			s.Publish = &PublishSettings{}
		}
		convert.Convert(req.Publish, s.Publish, convert.WithValueMode(convert.IgnoreNilValues))
	}
	if req.Behavior != nil {
		if s.Behavior == nil {
			s.Behavior = &BehaviorSettings{}
		}
		convert.Convert(req.Behavior, s.Behavior, convert.WithValueMode(convert.IgnoreNilValues))
	}
	s.Touch()
}

// UserSettingsUpdate is the DTO for partial updates of user settings.
type UserSettingsUpdate struct {
	Messages *MessageSettings
	Live     *LiveSettings
	Display  *DisplaySettings
	Publish  *PublishSettings
	Behavior *BehaviorSettings
}
