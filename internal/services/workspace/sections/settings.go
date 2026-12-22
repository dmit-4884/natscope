// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"context"
	"encoding/json"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
)

// settingsPayload carries the shareable settings sections (no secrets —
// UI/behavior toggles only).
type settingsPayload struct {
	Version  int                          `json:"version"`
	Settings *entities.UserSettingsUpdate `json:"settings"`
}

// SettingsSection exports/imports the singleton UserSettings.
type SettingsSection struct {
	svc   settingssvc.Service
	rules workspacesvc.Rules
}

// NewSettingsSection constructs the settings workspace section.
func NewSettingsSection(svc settingssvc.Service, rules workspacesvc.Rules) *SettingsSection {
	return &SettingsSection{svc: svc, rules: rules}
}

func (s *SettingsSection) Key() string { return "settings" }

func (s *SettingsSection) Describe(ctx context.Context) (entities.WorkspaceSectionInfo, error) {
	// Settings is a singleton; count is 1 when any section is configured.
	cur, err := s.svc.Get(ctx)
	if err != nil {
		return entities.WorkspaceSectionInfo{}, err
	}
	hasSettings := cur != nil && (cur.Messages != nil || cur.Live != nil ||
		cur.Display != nil || cur.Publish != nil || cur.Behavior != nil)
	count := int32(0)
	if hasSettings {
		count = 1
	}
	return entities.WorkspaceSectionInfo{Key: s.Key(), Title: "User Settings", Count: count}, nil
}

func (s *SettingsSection) Export(ctx context.Context) (json.RawMessage, error) {
	cur, err := s.svc.Get(ctx)
	if err != nil {
		return nil, err
	}
	upd := &entities.UserSettingsUpdate{}
	if cur != nil {
		upd = convert.Convert(cur, &entities.UserSettingsUpdate{})
	}
	return json.Marshal(settingsPayload{Version: sectionVersion, Settings: upd})
}

func (s *SettingsSection) Validate(
	_ context.Context,
	raw json.RawMessage,
	_ entities.WorkspaceStrategy,
) (entities.WorkspaceSectionReport, error) {
	settings, err := s.decode(raw)
	if err != nil || settings == nil {
		return entities.WorkspaceSectionReport{}, err
	}
	return entities.WorkspaceSectionReport{Updated: 1}, nil
}

func (s *SettingsSection) Import(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionResult, error) {
	settings, err := s.decode(raw)
	if err != nil || settings == nil {
		return entities.WorkspaceSectionResult{}, err
	}
	save := s.svc.Update
	if strategy == entities.WorkspaceStrategyReplace {
		save = s.svc.Replace
	}
	if _, err := save(ctx, settings); err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	return entities.WorkspaceSectionResult{Updated: 1}, nil
}

// decode returns the settings of the file, nil when it has none.
func (s *SettingsSection) decode(raw json.RawMessage) (*entities.UserSettingsUpdate, error) {
	var p settingsPayload
	if err := json.Unmarshal(raw, &p); err != nil || !supported(p.Version) {
		return nil, errs.ErrWorkspaceSectionInvalid
	}
	if p.Settings == nil {
		return nil, nil //nolint:nilnil // the file has no settings
	}
	if err := s.rules.Settings(p.Settings); err != nil {
		return nil, &errs.WorkspaceItemError{Item: s.Key(), Cause: err}
	}
	return p.Settings, nil
}
