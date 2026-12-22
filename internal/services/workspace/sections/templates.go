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
	"github.com/dmit-4884/natscope/internal/errs"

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
	items := slices.To(all, func(t *entities.MessageTemplate) templateItem {
		return *convert.Convert(t, &templateItem{})
	})
	return json.Marshal(newItemsPayload(items))
}

func (s *TemplatesSection) Validate(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionReport, error) {
	plan, err := s.plan(ctx, raw, strategy)
	if err != nil {
		return entities.WorkspaceSectionReport{}, err
	}
	return entities.WorkspaceSectionReport{
		Created: plan.created(), Updated: plan.updated, Deleted: plan.removed, Conflicts: plan.conflicts,
	}, nil
}

func (s *TemplatesSection) Import(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionResult, error) {
	plan, err := s.plan(ctx, raw, strategy)
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	if strategy == entities.WorkspaceStrategyReplace {
		_, err = s.svc.ReplaceAll(ctx, plan.templates)
	} else {
		err = s.svc.SaveAll(ctx, plan.templates)
	}
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	return entities.WorkspaceSectionResult{Created: plan.created(), Updated: plan.updated, Deleted: plan.removed}, nil
}

// templatesPlan is what an import of a file changes.
type templatesPlan struct {
	templates entities.MessageTemplates
	updated   int32
	removed   int32
	conflicts []string
}

func (p templatesPlan) created() int32 { return int32(len(p.templates)) - p.updated }

// plan checks the file against the stored templates. Names repeat among templates, so on merge each stored one stands
// for a single item of the same name, in the order of both lists.
func (s *TemplatesSection) plan(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (templatesPlan, error) {
	items, err := decodeItems[templateItem](raw)
	if err != nil {
		return templatesPlan{}, err
	}
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return templatesPlan{}, err
	}
	stored := slices.GroupBy(all, func(t *entities.MessageTemplate) string { return t.Name })

	var plan templatesPlan
	replace := strategy == entities.WorkspaceStrategyReplace
	if replace {
		plan.removed = int32(len(all))
	}
	for _, it := range items {
		it.Name = strings.TrimSpace(it.Name)
		if err := s.rules.Template(convert.Convert(it, &entities.MessageTemplateCreate{})); err != nil {
			return templatesPlan{}, &errs.WorkspaceItemError{Item: it.Name, Cause: err}
		}
		same := stored[it.Name]
		if len(same) > 0 {
			plan.conflicts = append(plan.conflicts, it.Name)
		}
		template := entities.MessageTemplateNew()
		if len(same) > 0 && !replace {
			template, stored[it.Name] = same[0], same[1:]
			plan.updated++
		}
		template.ApplyUpdate(convert.Convert(it, &entities.MessageTemplateUpdate{}))
		template.Headers, template.Wildcards = it.Headers, it.Wildcards
		plan.templates = append(plan.templates, template)
	}
	return plan, nil
}
