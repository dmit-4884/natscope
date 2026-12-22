// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"cmp"
	"context"
	"encoding/json"

	"github.com/altessa-s/go-atlas-core/collections/maps"
	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
)

type mappingItem struct {
	Pattern     string `json:"pattern"`
	MessageType string `json:"messageType"`
	// SourceName is the portable export-time key, resolved back to the local id on
	// import; SourceID is only a same-machine fallback.
	SourceName        string       `json:"sourceName,omitempty"`
	SourceID          string       `json:"sourceId,omitempty"`
	PinnedFingerprint *string      `json:"pinnedFingerprint,omitempty"`
	Framing           *framingItem `json:"framing,omitempty"`
}

type framingItem struct {
	Kind     string `json:"kind"`
	SchemaID int32  `json:"schemaId,omitempty"`
	Prefix   []byte `json:"prefix,omitempty"`
	Suffix   []byte `json:"suffix,omitempty"`
}

func exportFraming(f entities.Framing) *framingItem {
	if f.Kind == entities.FramingNone {
		return nil
	}
	return convert.Convert(&f, &framingItem{})
}

func (it mappingItem) framing() entities.Framing {
	if it.Framing == nil {
		return entities.Framing{}
	}
	return *convert.Convert(it.Framing, &entities.Framing{})
}

// MappingsSection exports/imports subject→message-type mappings, keyed by
// pattern and source; sources are resolved by name, so proto_sources must import first.
type MappingsSection struct {
	svc      mappingssvc.Service
	protoSvc protosvc.SourceManager
	rules    workspacesvc.Rules
}

// NewMappingsSection constructs the section. protoSvc translates source id↔name
// for portable imports; nil in tests round-trips by raw source id.
func NewMappingsSection(svc mappingssvc.Service, protoSvc protosvc.SourceManager, rules workspacesvc.Rules) *MappingsSection {
	return &MappingsSection{svc: svc, protoSvc: protoSvc, rules: rules}
}

func (s *MappingsSection) Key() string { return "mappings" }

func (s *MappingsSection) Describe(ctx context.Context) (entities.WorkspaceSectionInfo, error) {
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return entities.WorkspaceSectionInfo{}, err
	}
	return entities.WorkspaceSectionInfo{Key: s.Key(), Title: "Subject Mappings", Count: int32(len(all))}, nil
}

func (s *MappingsSection) Export(ctx context.Context) (json.RawMessage, error) {
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return nil, err
	}
	idToName, err := s.sourceIDToName(ctx)
	if err != nil {
		return nil, err
	}
	items := make([]mappingItem, 0, len(all))
	for _, m := range all {
		items = append(items, mappingItem{
			Pattern:           m.Pattern,
			MessageType:       m.MessageType,
			SourceName:        idToName[m.SourceID], // "" when unresolved — falls back to SourceID on import
			SourceID:          m.SourceID,
			PinnedFingerprint: m.PinnedFingerprint,
			Framing:           exportFraming(m.Framing),
		})
	}
	return json.Marshal(newItemsPayload(items))
}

func (s *MappingsSection) Validate(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionReport, error) {
	items, err := decodeItems[mappingItem](raw)
	if err != nil {
		return entities.WorkspaceSectionReport{}, err
	}
	plan, all, err := s.plan(ctx, items)
	if err != nil {
		return entities.WorkspaceSectionReport{}, err
	}
	// The file's own sources are imported before its mappings, so a source missing now may exist by then.
	if err := s.checkItems(plan, strategy, func(m plannedMapping) string { return cmp.Or(m.sourceID, m.item.SourceName) }); err != nil {
		return entities.WorkspaceSectionReport{}, err
	}

	var rep entities.WorkspaceSectionReport
	for _, m := range plan {
		if m.existing != nil {
			rep.Conflicts = append(rep.Conflicts, m.item.Pattern)
		}
	}
	if strategy == entities.WorkspaceStrategyReplace {
		rep.Created, rep.Deleted = int32(len(items)), int32(len(all))
		return rep, nil
	}
	rep.Updated = int32(len(rep.Conflicts))
	rep.Created = int32(len(items)) - rep.Updated
	return rep, nil
}

func (s *MappingsSection) Import(
	ctx context.Context,
	raw json.RawMessage,
	strategy entities.WorkspaceStrategy,
) (entities.WorkspaceSectionResult, error) {
	items, err := decodeItems[mappingItem](raw)
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	plan, all, err := s.plan(ctx, items)
	if err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	if err := s.checkItems(plan, strategy, func(m plannedMapping) string { return m.sourceID }); err != nil {
		return entities.WorkspaceSectionResult{}, err
	}

	if strategy == entities.WorkspaceStrategyReplace {
		set := slices.To(plan, func(m plannedMapping) *entities.SubjectMappingCreate { return m.item.create(m.sourceID) })
		if _, err := s.svc.ReplaceAll(ctx, set, false); err != nil {
			return entities.WorkspaceSectionResult{}, err
		}
		return entities.WorkspaceSectionResult{Created: int32(len(set)), Deleted: int32(len(all))}, nil
	}
	set, updated := merged(plan, all)
	if _, err := s.svc.ReplaceAll(ctx, set, true); err != nil {
		return entities.WorkspaceSectionResult{}, err
	}
	return entities.WorkspaceSectionResult{Created: int32(len(items)) - updated, Updated: updated}, nil
}

// merged returns all the local mappings with the file's in place of those they stand for, and how many those are.
func merged(plan []plannedMapping, all entities.SubjectMappings) (set []*entities.SubjectMappingCreate, updated int32) {
	replaced := make(map[*entities.SubjectMapping]*entities.SubjectMappingCreate, len(plan))
	for _, m := range plan {
		if m.existing == nil {
			set = append(set, m.item.create(m.sourceID))
			continue
		}
		in := m.item.create(m.existing.SourceID)
		// A pin names a schema of the file's source, which the local mapping may not use.
		if m.sourceID != m.existing.SourceID {
			in.PinnedFingerprint = nil
		}
		replaced[m.existing] = in
	}
	for _, m := range all {
		if in, ok := replaced[m]; ok {
			set = append(set, in)
		} else {
			set = append(set, convert.Convert(m, &entities.SubjectMappingCreate{}))
		}
	}
	return set, int32(len(replaced))
}

// plannedMapping is a file's mapping with its source resolved to a local id and the local mapping it stands for, if any.
type plannedMapping struct {
	item     mappingItem
	sourceID string
	existing *entities.SubjectMapping
}

// plan pairs the file's mappings with the local ones, which it returns too. A mapping is its pattern and source; one
// whose source is unknown here stands for the only local mapping of its pattern, which keeps its own source.
func (s *MappingsSection) plan(ctx context.Context, items []mappingItem) ([]plannedMapping, entities.SubjectMappings, error) {
	sources, err := s.listSources(ctx)
	if err != nil {
		return nil, nil, err
	}
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return nil, nil, err
	}
	nameToID := maps.FromSliceWith(sources, func(src *entities.ProtoSource) (string, string) { return src.Name, src.Id })
	known := maps.FromSliceWith(sources, func(src *entities.ProtoSource) (string, struct{}) { return src.Id, struct{}{} })
	type key struct{ pattern, sourceID string }
	byKey := maps.FromSliceWith(all, func(m *entities.SubjectMapping) (key, *entities.SubjectMapping) {
		return key{m.Pattern, m.SourceID}, m
	})
	byPattern := make(map[string][]*entities.SubjectMapping, len(all))
	for _, m := range all {
		byPattern[m.Pattern] = append(byPattern[m.Pattern], m)
	}

	plan := make([]plannedMapping, len(items))
	taken := make(map[*entities.SubjectMapping]bool, len(items))
	for i, it := range items {
		sourceID := s.resolveSourceID(it, nameToID)
		plan[i] = plannedMapping{item: it, sourceID: sourceID, existing: byKey[key{it.Pattern, sourceID}]}
		taken[plan[i].existing] = true
	}
	for i, m := range plan {
		_, isKnown := known[m.sourceID]
		if same := byPattern[m.item.Pattern]; m.existing == nil && !isKnown && len(same) == 1 && !taken[same[0]] {
			plan[i].existing = same[0]
			taken[same[0]] = true
		}
	}
	return plan, all, nil
}

// checkItems refuses a file with a malformed mapping or one listed twice, before anything changes.
func (s *MappingsSection) checkItems(plan []plannedMapping, strategy entities.WorkspaceStrategy, sourceOf func(plannedMapping) string) error {
	type key struct{ pattern, sourceID string }
	seen := make(map[key]bool, len(plan))
	for _, m := range plan {
		sourceID := sourceOf(m)
		if m.existing != nil && strategy != entities.WorkspaceStrategyReplace {
			sourceID = m.existing.SourceID
		}
		in := m.item.create(sourceID)
		if err := cmp.Or(s.rules.Mapping(in), s.svc.ValidateCreate(in)); err != nil {
			return &errs.WorkspaceItemError{Item: m.item.Pattern, Cause: err}
		}
		if seen[key{in.Pattern, in.SourceID}] {
			return &errs.WorkspaceItemError{Item: m.item.Pattern, Cause: errs.ErrMappingDuplicateInBatch}
		}
		seen[key{in.Pattern, in.SourceID}] = true
	}
	return nil
}

func (it mappingItem) create(sourceID string) *entities.SubjectMappingCreate {
	return &entities.SubjectMappingCreate{
		Pattern:           it.Pattern,
		MessageType:       it.MessageType,
		SourceID:          sourceID,
		PinnedFingerprint: it.PinnedFingerprint,
		Framing:           it.framing(),
	}
}

// resolveSourceID prefers the portable SourceName resolved against local
// sources, falling back to the raw SourceID.
func (s *MappingsSection) resolveSourceID(it mappingItem, nameToID map[string]string) string {
	if it.SourceName != "" {
		if id, ok := nameToID[it.SourceName]; ok {
			return id
		}
	}
	return it.SourceID
}

func (s *MappingsSection) sourceIDToName(ctx context.Context) (map[string]string, error) {
	srcs, err := s.listSources(ctx)
	if err != nil {
		return nil, err
	}
	return maps.FromSliceWith(srcs, func(src *entities.ProtoSource) (string, string) {
		return src.Id, src.Name
	}), nil
}

// listSources returns local proto sources, or empty when no proto service is
// wired (tests).
func (s *MappingsSection) listSources(ctx context.Context) (entities.ProtoSources, error) {
	if s.protoSvc == nil {
		return nil, nil
	}
	return s.protoSvc.ListAllSources(ctx)
}
