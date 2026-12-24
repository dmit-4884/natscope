// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/altessa-s/go-atlas-core/collections/maps"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
)

type mappingItem struct {
	Pattern     string `json:"pattern"`
	MessageType string `json:"messageType"`
	// SourceName is the portable export-time key, resolved back to the local id on
	// import; SourceID only finds the source of an entry without a name.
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

// exportMapping is m in the file; sourceName is empty for a source that is gone.
func exportMapping(m *entities.SubjectMapping, sourceName string) mappingItem {
	return mappingItem{
		Pattern:           m.Pattern,
		MessageType:       m.MessageType,
		SourceName:        sourceName,
		SourceID:          m.SourceID,
		PinnedFingerprint: m.PinnedFingerprint,
		Framing:           exportFraming(m.Framing),
	}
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
		items = append(items, exportMapping(m, idToName[m.SourceID]))
	}
	return json.Marshal(newItemsPayload(items))
}

// Plan works out what an import of in does. A mapping is its pattern and source; one whose source is neither here nor
// brought by this import is left out, because it could decode nothing.
func (s *MappingsSection) Plan(ctx context.Context, in workspacesvc.SectionImport) (workspacesvc.Plan, error) {
	items, problem := decodeItems[mappingItem](in.Payload)
	if problem != "" {
		return refused(problem), nil
	}
	all, err := s.svc.ListAll(ctx)
	if err != nil {
		return workspacesvc.Plan{}, err
	}
	sources := in.Sources
	if sources == nil {
		if sources, err = storedSources(ctx, s.protoSvc); err != nil {
			return workspacesvc.Plan{}, err
		}
	}
	importer := mappingImport{svc: s.svc, rules: s.rules, strategy: in.Strategy, byName: map[string]workspacesvc.Source{}, byID: map[string]workspacesvc.Source{}}
	for _, source := range sources {
		importer.byName[source.Name], importer.byID[source.ID] = source, source
	}
	changes, report, basis := matching[mappingItem, *entities.SubjectMapping]{
		key: func(it mappingItem) string {
			if source, ok := importer.source(it); ok {
				return mappingKey(it.Pattern, source.ID)
			}
			return mappingKey(it.Pattern, it.SourceID) + it.SourceName
		},
		storedKey: func(m *entities.SubjectMapping) string { return mappingKey(m.Pattern, m.SourceID) },
		name:      func(it mappingItem) string { return strings.TrimSpace(it.Pattern) },
		stored:    func(m *entities.SubjectMapping) (entities.BaseEntity, string) { return m.BaseEntity, m.Pattern },
		merge:     importer.merge,
	}.plan(items, all, in.Strategy)
	if in.Strategy == entities.WorkspaceStrategyReplace {
		changes = importer.inFileOrder(items, all, changes)
	}
	return workspacesvc.Plan{Report: report, Basis: basis, Apply: func(ctx context.Context) (workspacesvc.Finish, error) {
		finish, err := s.svc.Import(ctx, changes)
		if err != nil {
			return nil, err
		}
		return func(ctx context.Context) []entities.WorkspaceNote { finish(ctx); return nil }, nil
	}}, nil
}

func mappingKey(pattern, sourceID string) string {
	return strings.TrimSpace(pattern) + "\x00" + sourceID
}

// mappingImport makes mappings of the items of a file, for the sources as the import leaves them.
type mappingImport struct {
	svc          mappingssvc.Service
	rules        workspacesvc.Rules
	strategy     entities.WorkspaceStrategy
	byName, byID map[string]workspacesvc.Source
}

// source prefers the name, which holds on every machine, to the id.
func (m mappingImport) source(it mappingItem) (workspacesvc.Source, bool) {
	if source, ok := m.byName[it.SourceName]; ok && it.SourceName != "" {
		return source, true
	}
	source, ok := m.byID[it.SourceID]
	return source, ok && it.SourceName == ""
}

func (m mappingImport) merge(it mappingItem, stored *entities.SubjectMapping, found bool) (merged[*entities.SubjectMapping], error) {
	var out merged[*entities.SubjectMapping]
	source, known := m.source(it)
	if !known && !found {
		out.skip = "its proto source is neither here nor in the file"
		if it.SourceName != "" {
			out.skip = fmt.Sprintf("its proto source %q is not here: import that source too", it.SourceName)
		}
		return out, nil
	}
	in := &entities.SubjectMappingCreate{
		Pattern:           it.Pattern,
		MessageType:       it.MessageType,
		SourceID:          cmp.Or(source.ID, it.SourceID),
		PinnedFingerprint: it.PinnedFingerprint,
		Framing:           it.framing(),
	}
	if err := cmp.Or(m.rules.Mapping(in), m.svc.ValidateCreate(in)); err != nil {
		return out, err
	}
	if !found {
		out.entity = convert.Convert(in, entities.SubjectMappingNew())
	} else {
		out.entity = new(*stored)
		out.entity.MessageType, out.entity.Framing = in.MessageType, in.Framing
		if in.PinnedFingerprint != nil || m.strategy == entities.WorkspaceStrategyReplace {
			out.entity.PinnedFingerprint = in.PinnedFingerprint
		}
		if out.changed = !same(exportMapping(stored, ""), exportMapping(out.entity, "")); out.changed {
			out.entity.Touch()
		}
	}
	if pin := out.entity.PinnedFingerprint; known && pin != nil && !slices.Contains(source.Fingerprints, *pin) {
		out.warnings = append(out.warnings, fmt.Sprintf(
			"is pinned to the schema version %.12s, which is neither here nor in the file: its messages are not decoded until you choose another", *pin))
	}
	return out, nil
}

// inFileOrder creates mappings of one pattern anew when the file has them in another order, which decides between them.
func (m mappingImport) inFileOrder(
	items []mappingItem,
	all entities.SubjectMappings,
	changes entities.Changes[*entities.SubjectMapping],
) entities.Changes[*entities.SubjectMapping] {
	result := make(map[string]*entities.SubjectMapping, len(all))
	for _, stored := range slices.Concat(all, changes.Save) {
		result[mappingKey(stored.Pattern, stored.SourceID)] = stored
	}
	last := make(map[string]*entities.SubjectMapping)
	for _, it := range items {
		source, known := m.source(it)
		if !known {
			continue
		}
		mapping, ok := result[mappingKey(it.Pattern, source.ID)]
		if !ok {
			continue
		}
		if previous := last[mapping.Pattern]; previous != nil && !previous.CreatedAt.Before(mapping.CreatedAt) {
			anew := *mapping
			anew.BaseEntity = *entities.New()
			changes.Save = append(slices.DeleteFunc(changes.Save, func(saved *entities.SubjectMapping) bool { return saved == mapping }), &anew)
			changes.Delete = append(changes.Delete, mapping.Id)
			mapping = &anew
		}
		last[mapping.Pattern] = mapping
	}
	return changes
}

func (s *MappingsSection) sourceIDToName(ctx context.Context) (map[string]string, error) {
	if s.protoSvc == nil {
		return nil, nil //nolint:nilnil // tests export without sources
	}
	srcs, err := s.protoSvc.ListAllSources(ctx)
	if err != nil {
		return nil, err
	}
	return maps.FromSliceWith(srcs, func(src *entities.ProtoSource) (string, string) {
		return src.Id, src.Name
	}), nil
}
