// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

	templatessvc "github.com/dmit-4884/natscope/internal/services/templates"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
)

type templateItem struct {
	Name        string            `json:"name"`
	Subject     string            `json:"subject"`
	MessageType string            `json:"messageType"`
	Data        string            `json:"data"`
	Headers     map[string]string `json:"headers,omitempty"`
	Wildcards   []string          `json:"wildcards,omitempty"`
}

// TemplatesSection exports/imports publish templates, keyed by name. No
// secrets.
type TemplatesSection struct {
	svc   templatessvc.Service
	rules workspacesvc.Rules
}

// NewTemplatesSection constructs the templates workspace section.
func NewTemplatesSection(svc templatessvc.Service, rules workspacesvc.Rules) *TemplatesSection {
	return &TemplatesSection{svc: svc, rules: rules}
}

func (s *TemplatesSection) Key() string { return "templates" }

func (s *TemplatesSection) Describe(ctx context.Context) (entities.WorkspaceSectionInfo, error) {
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return entities.WorkspaceSectionInfo{}, err
	}
	return entities.WorkspaceSectionInfo{Key: s.Key(), Title: "Publish Templates", Count: int32(len(all))}, nil
}

func (s *TemplatesSection) Export(ctx context.Context) (json.RawMessage, error) {
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return nil, err
	}
	return json.Marshal(newItemsPayload(slices.To(all, exportTemplate)))
}

// Plan works out what an import of in does. Names repeat among templates, so each stored one stands for a single item of
// the same name, in the order of both lists.
func (s *TemplatesSection) Plan(ctx context.Context, in workspacesvc.SectionImport) (workspacesvc.Plan, error) {
	items, problem := decodeItems[templateItem](in.Payload)
	if problem != "" {
		return refused(problem), nil
	}
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return workspacesvc.Plan{}, err
	}
	name := func(it templateItem) string { return strings.TrimSpace(it.Name) }
	changes, report, basis := matching[templateItem, *entities.MessageTemplate]{
		key:       name,
		storedKey: func(t *entities.MessageTemplate) string { return t.Name },
		name:      name,
		stored:    func(t *entities.MessageTemplate) (entities.BaseEntity, string) { return t.BaseEntity, t.Name },
		repeats:   true,
		merge:     s.merge,
	}.plan(items, all, in.Strategy)
	return workspacesvc.Plan{Report: report, Basis: basis, Apply: func(ctx context.Context) (workspacesvc.Finish, error) {
		return nil, s.svc.Import(ctx, changes)
	}}, nil
}

func (s *TemplatesSection) merge(
	it templateItem,
	stored *entities.MessageTemplate,
	found bool,
) (merged[*entities.MessageTemplate], error) {
	it.Name = strings.TrimSpace(it.Name)
	if err := s.rules.Template(convert.Convert(it, &entities.MessageTemplateCreate{})); err != nil {
		return merged[*entities.MessageTemplate]{}, err
	}
	next := entities.MessageTemplateNew()
	if found {
		next = new(*stored)
	}
	changed := !found || !same(exportTemplate(stored), it)
	next.Name, next.Subject, next.MessageType, next.Data = it.Name, it.Subject, it.MessageType, it.Data
	next.Headers, next.Wildcards = it.Headers, it.Wildcards
	if found && changed {
		next.Touch()
	}
	return merged[*entities.MessageTemplate]{entity: next, changed: changed}, nil
}

func exportTemplate(t *entities.MessageTemplate) templateItem {
	return *convert.Convert(t, &templateItem{})
}
