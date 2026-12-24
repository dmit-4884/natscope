// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package workspace implements the domain-agnostic coordinator: it iterates the
// Section registry to export, validate, and import.
package workspace

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"sort"
	"sync"
	"time"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/encoding/hash"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
	slicesx "slices"
)

const mebibyte = 1 << 20

// Service is the registry-driven workspace coordinator.
type Service struct {
	sections map[string]workspacesvc.Section
	order    []string // section keys, sorted for stable output
	maxBytes int      // size limit of an exported file
	db       workspacesvc.Transactor

	// importing lets one import run at a time.
	importing sync.Mutex
}

// New builds the service from registered sections, which save to db; duplicate
// keys resolve last-wins, keys sorted for deterministic output.
func New(sections []workspacesvc.Section, db workspacesvc.Transactor) *Service {
	m := make(map[string]workspacesvc.Section, len(sections))
	for _, s := range sections {
		if s == nil {
			continue
		}
		m[s.Key()] = s
	}
	order := make([]string, 0, len(m))
	for k := range m {
		order = append(order, k)
	}
	sort.Strings(order)
	return &Service{sections: m, order: order, maxBytes: entities.WorkspaceFileMaxBytes, db: db}
}

// ListSections returns each section's self-description in key order; a failed
// Describe yields a zero count rather than aborting.
func (s *Service) ListSections(ctx context.Context) ([]entities.WorkspaceSectionInfo, error) {
	out := make([]entities.WorkspaceSectionInfo, 0, len(s.order))
	for _, k := range s.order {
		info, err := s.sections[k].Describe(ctx)
		if err != nil {
			out = append(out, entities.WorkspaceSectionInfo{Key: k, Title: k, Count: 0})
			continue
		}
		out = append(out, info)
	}
	return out, nil
}

// Export builds a workspace file from the requested keys (empty = all). It refuses to write one an import would not
// read.
func (s *Service) Export(ctx context.Context, keys []string) ([]byte, error) {
	selected, err := s.selectExportKeys(keys)
	if err != nil {
		return nil, err
	}
	file := entities.WorkspaceFile{
		Version:    entities.WorkspaceFileVersion,
		ExportedAt: time.Now().UnixMilli(),
		Sections:   make(map[string]json.RawMessage, len(selected)),
	}
	for _, k := range selected {
		if file.Sections[k], err = s.sections[k].Export(ctx); err != nil {
			return nil, err
		}
	}
	payload, err := json.MarshalIndent(file, "", "  ")
	if err != nil {
		return nil, err
	}
	if len(payload) > s.maxBytes {
		return nil, &errs.WorkspaceFileError{Reason: fmt.Sprintf(
			"the file would take %d MiB, and an import reads %d MiB at most: export fewer sections at a time",
			(len(payload)+mebibyte-1)/mebibyte, s.maxBytes/mebibyte)}
	}
	return payload, nil
}

// Validate tells what Import would do, without changing anything.
func (s *Service) Validate(ctx context.Context, in entities.WorkspaceImport) (*entities.WorkspacePreview, error) {
	file, selected, err := s.parseAndSelect(in.Payload, in.Keys)
	if err != nil {
		return nil, err
	}
	plans, err := s.plan(ctx, file, selected, in.Strategy)
	if err != nil {
		return nil, err
	}
	reports := slices.To(plans, func(p workspacesvc.Plan) entities.WorkspaceSectionReport { return p.Report })
	id, err := planID(plans)
	if err != nil {
		return nil, err
	}
	return &entities.WorkspacePreview{
		Reports:      reports,
		FileSections: slicesx.Sorted(maps.Keys(file.Sections)),
		PlanID:       id,
	}, nil
}

// Import saves everything the file names in one transaction, so that a failure or a crash leaves the workspace as it
// was. It runs to the end even when the caller goes away.
func (s *Service) Import(ctx context.Context, in entities.WorkspaceImport) ([]entities.WorkspaceSectionReport, error) {
	file, selected, err := s.parseAndSelect(in.Payload, in.Keys)
	if err != nil {
		return nil, err
	}
	ctx = context.WithoutCancel(ctx)
	s.importing.Lock()
	defer s.importing.Unlock()

	plans, err := s.plan(ctx, file, selected, in.Strategy)
	if err != nil {
		return nil, err
	}
	reports := slices.To(plans, func(p workspacesvc.Plan) entities.WorkspaceSectionReport { return p.Report })
	if problems := problemsOf(reports); len(problems) > 0 {
		return nil, &errs.WorkspaceProblemsError{Problems: problems}
	}
	id, err := planID(plans)
	if err != nil {
		return nil, err
	}
	if in.PlanID != "" && in.PlanID != id {
		return nil, errs.ErrWorkspacePlanChanged
	}

	finishers := make([]workspacesvc.Finish, len(plans))
	err = s.db.WithTransaction(ctx, func(ctx context.Context) error {
		for i, plan := range plans {
			if plan.Apply == nil {
				continue
			}
			if finishers[i], err = plan.Apply(ctx); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	// The mappings before the sources: a reload of the schemas looks at them. The rest in the order they were saved.
	for i, finish := range slicesx.Backward(finishers) {
		if finish != nil {
			reports[i].Unfinished = finish(ctx)
		}
	}
	return reports, nil
}

// plan works out what the import of the selected sections does. A section learns what the ones before it leave behind.
func (s *Service) plan(
	ctx context.Context,
	file entities.WorkspaceFile,
	selected []string,
	strategy entities.WorkspaceStrategy,
) ([]workspacesvc.Plan, error) {
	plans := make([]workspacesvc.Plan, 0, len(selected))
	var sources []workspacesvc.Source
	for _, key := range orderForApply(selected) {
		section, ok := s.sections[key]
		if !ok {
			plans = append(plans, workspacesvc.Plan{Report: entities.WorkspaceSectionReport{Key: key, Unknown: true}})
			continue
		}
		plan, err := section.Plan(ctx, workspacesvc.SectionImport{
			Payload: file.Sections[key], Strategy: normalizeStrategy(strategy), Sources: sources,
		})
		if err != nil {
			return nil, err
		}
		if plan.Sources != nil {
			sources = plan.Sources
		}
		plan.Report.Key = key
		plans = append(plans, plan)
	}
	return plans, nil
}

// planID stands for what plans do and to which versions of the stored entries.
func planID(plans []workspacesvc.Plan) (string, error) {
	type planned struct {
		Report entities.WorkspaceSectionReport
		Basis  []string
	}
	data, err := json.Marshal(slices.To(plans, func(p workspacesvc.Plan) planned { return planned{p.Report, p.Basis} }))
	if err != nil {
		return "", err
	}
	return hash.SHA256HexBytes(data), nil
}

func problemsOf(reports []entities.WorkspaceSectionReport) []string {
	var out []string
	for _, report := range reports {
		for _, problem := range report.Problems {
			out = append(out, fmt.Sprintf("%s: %s", cmp.Or(problem.Item, report.Key), problem.Text))
		}
	}
	return out
}

// selectExportKeys returns the requested registered keys sorted (empty = all);
// an unregistered requested key is a hard error.
func (s *Service) selectExportKeys(keys []string) ([]string, error) {
	if len(keys) == 0 {
		return s.order, nil
	}
	out := make([]string, 0, len(keys))
	for _, k := range keys {
		if _, ok := s.sections[k]; !ok {
			return nil, errs.ErrWorkspaceUnknownSection
		}
		out = append(out, k)
	}
	sort.Strings(out)
	return out, nil
}

// parseAndSelect parses the file and returns the requested keys intersected
// with its sections (empty = all), sorted.
func (s *Service) parseAndSelect(payload []byte, keys []string) (entities.WorkspaceFile, []string, error) {
	file, err := readFile(payload)
	if err != nil {
		return entities.WorkspaceFile{}, nil, err
	}

	var selected []string
	if len(keys) == 0 {
		for k := range file.Sections {
			selected = append(selected, k)
		}
	} else {
		for _, k := range keys {
			// An unregistered key is an error, as in Export; a registered key absent from the file is not.
			if _, ok := s.sections[k]; !ok {
				return entities.WorkspaceFile{}, nil, errs.ErrWorkspaceUnknownSection
			}
			if _, ok := file.Sections[k]; ok {
				selected = append(selected, k)
			}
		}
	}
	sort.Strings(selected)
	return file, selected, nil
}

// readFile tells apart what is no JSON, JSON of something else and the file of a newer natscope.
func readFile(payload []byte) (entities.WorkspaceFile, error) {
	var file entities.WorkspaceFile
	if !json.Valid(payload) {
		return file, &errs.WorkspaceFileError{Reason: "this is not a workspace file: it is not valid JSON, or a part of it is missing"}
	}
	if err := json.Unmarshal(payload, &file); err != nil || file.Sections == nil || file.Version < 1 {
		return file, &errs.WorkspaceFileError{Reason: "this JSON is not a workspace file: choose one that Download workspace wrote"}
	}
	if file.Version > entities.WorkspaceFileVersion {
		return file, &errs.WorkspaceFileError{Reason: "this file comes from a newer version of natscope: update natscope to import it"}
	}
	return file, nil
}

func normalizeStrategy(s entities.WorkspaceStrategy) entities.WorkspaceStrategy {
	if s == entities.WorkspaceStrategyReplace {
		return entities.WorkspaceStrategyReplace
	}
	return entities.WorkspaceStrategyMerge
}

// orderForApply sorts keys into dependency-safe order then by key:
// proto_sources must apply before mappings (which resolve source names→ids).
func orderForApply(keys []string) []string {
	out := append([]string(nil), keys...)
	sort.SliceStable(out, func(i, j int) bool {
		pi, pj := importPriority(out[i]), importPriority(out[j])
		if pi != pj {
			return pi < pj
		}
		return out[i] < out[j]
	})
	return out
}

// Apply-order priorities (lower runs first): proto_sources before mappings;
// everything else sits between them.
const (
	priorityProtoSources = 0
	priorityDefault      = 10
	priorityMappings     = 20
)

// importPriority orders proto_sources before mappings; all else sits between.
func importPriority(key string) int {
	switch key {
	case "proto_sources":
		return priorityProtoSources
	case "mappings":
		return priorityMappings
	default:
		return priorityDefault
	}
}
