// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"reflect"
	"slices"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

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

// Plan works out what an import of in does; its report names the settings.
func (s *SettingsSection) Plan(ctx context.Context, in workspacesvc.SectionImport) (workspacesvc.Plan, error) {
	var p settingsPayload
	if err := json.Unmarshal(in.Payload, &p); err != nil || p.Version < 1 {
		return refused(sectionDamaged), nil
	}
	if p.Version > sectionVersion {
		return refused(sectionNewer), nil
	}
	if p.Settings == nil {
		return workspacesvc.Plan{}, nil
	}
	if problems := s.problems(p.Settings); len(problems) > 0 {
		return workspacesvc.Plan{Report: entities.WorkspaceSectionReport{Problems: problems}}, nil
	}

	current, err := s.svc.Get(ctx)
	if err != nil {
		return workspacesvc.Plan{}, err
	}
	next := entities.UserSettingsNew()
	next.BaseEntity = current.BaseEntity
	if in.Strategy == entities.WorkspaceStrategyMerge {
		next.ApplyUpdate(settingsUpdate(current))
	}
	next.ApplyUpdate(p.Settings)

	report := compareSettings(settingsUpdate(current), settingsUpdate(next))
	if len(report.Added)+len(report.Changed)+len(report.Deleted) == 0 {
		return workspacesvc.Plan{Report: report}, nil
	}
	return workspacesvc.Plan{Report: report, Basis: []string{versionOf(current.BaseEntity)}, Apply: func(ctx context.Context) (workspacesvc.Finish, error) {
		finish, err := s.svc.Import(ctx, next)
		if err != nil {
			return nil, err
		}
		return func(context.Context) []entities.WorkspaceNote { finish(); return nil }, nil
	}}, nil
}

// problems checks each setting by itself, as the rules name only the first value they refuse.
func (s *SettingsSection) problems(settings *entities.UserSettingsUpdate) []entities.WorkspaceNote {
	var problems []entities.WorkspaceNote
	groups := reflect.ValueOf(settings).Elem()
	for group, section := range groups.Fields() {
		if section.IsNil() {
			continue
		}
		for field, value := range section.Elem().Fields() {
			alone := &entities.UserSettingsUpdate{}
			only := reflect.New(section.Type().Elem())
			only.Elem().FieldByIndex(field.Index).Set(value)
			reflect.ValueOf(alone).Elem().FieldByIndex(group.Index).Set(only)
			if err := s.rules.Settings(alone); err != nil {
				problems = append(problems, entities.WorkspaceNote{Text: err.Error()})
			}
		}
	}
	return problems
}

func settingsUpdate(settings *entities.UserSettings) *entities.UserSettingsUpdate {
	return convert.Convert(settings, &entities.UserSettingsUpdate{})
}

// compareSettings names the settings by group and name. One that goes back to its default counts as deleted.
func compareSettings(before, after *entities.UserSettingsUpdate) entities.WorkspaceSectionReport {
	var report entities.WorkspaceSectionReport
	old, now := settingValues(before), settingValues(after)
	for _, name := range slices.Sorted(maps.Keys(now)) {
		value, had := old[name]
		switch {
		case !had:
			report.Added = append(report.Added, name)
		case value != now[name]:
			report.Changed = append(report.Changed, name)
		default:
			report.Unchanged = append(report.Unchanged, name)
		}
	}
	for _, name := range slices.Sorted(maps.Keys(old)) {
		if _, has := now[name]; !has {
			report.Deleted = append(report.Deleted, name)
		}
	}
	return report
}

// settingValues maps the name of every setting that is set, such as Display.Density, to its value.
func settingValues(settings *entities.UserSettingsUpdate) map[string]string {
	values := make(map[string]string)
	groups := reflect.ValueOf(settings).Elem()
	for group, section := range groups.Fields() {
		if section.IsNil() {
			continue
		}
		for field, value := range section.Elem().Fields() {
			if !value.IsNil() {
				values[group.Name+"."+field.Name] = fmt.Sprint(value.Elem())
			}
		}
	}
	return values
}
