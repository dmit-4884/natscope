// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mcptransport

import (
	"context"
	"slices"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"

	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
)

const maxTypeSuggestions = 5

// Schemas finds the message types of the enabled proto sources and names the sources, which the rest of natscope knows
// by id.
type Schemas struct {
	registry protosvc.Registry
	sources  protosvc.SourceManager
}

// NewSchemas creates the type lookup shared by all toolsets.
func NewSchemas(registry protosvc.Registry, sources protosvc.SourceManager) *Schemas {
	return &Schemas{registry: registry, sources: sources}
}

// SourceNames maps the ids of the proto sources to their names.
func (s *Schemas) SourceNames(ctx context.Context) (map[string]string, error) {
	all, err := s.sources.ListAllSources(ctx)
	if err != nil {
		return nil, err
	}
	names := make(map[string]string, len(all))
	for _, source := range all {
		names[source.Id] = source.Name
	}
	return names, nil
}

// MessageTypes lists the message types of every enabled source.
func (s *Schemas) MessageTypes(ctx context.Context) ([]entities.SchemaType, error) {
	all, err := s.registry.ListTypes(ctx, "")
	if err != nil {
		return nil, err
	}
	var out []entities.SchemaType
	for _, t := range all {
		if t.Kind == entities.SchemaTypeMessage {
			out = append(out, t)
		}
	}
	return out, nil
}

// LookupType finds a loaded Protobuf message type by full name; sourceID disambiguates types defined by several sources.
func (s *Schemas) LookupType(ctx context.Context, name, sourceID string) (entities.SchemaType, error) {
	name = strings.TrimPrefix(strings.TrimSpace(name), ".")
	all, err := s.MessageTypes(ctx)
	if err != nil {
		return entities.SchemaType{}, err
	}
	var found []entities.SchemaType
	for _, m := range all {
		if m.FullName == name && (sourceID == "" || m.SourceID == sourceID) {
			found = append(found, m)
		}
	}
	switch len(found) {
	case 1:
		return found[0], nil
	case 0:
		return entities.SchemaType{}, Errorf("message type %q is not loaded%s", name, suggestTypes(all, name))
	default:
		names, err := s.SourceNames(ctx)
		if err != nil {
			return entities.SchemaType{}, err
		}
		sources := make([]string, len(found))
		for i, m := range found {
			sources[i] = names[m.SourceID] + " (" + m.SourceID + ")"
		}
		return entities.SchemaType{}, Errorf("message type %q is defined by several sources: pass the sourceId of %s",
			name, strings.Join(sources, " or "))
	}
}

// suggestTypes offers the loaded types most like name: those with its short name, then those that have it as a part of
// their own, and last those of a package that does.
func suggestTypes(all []entities.SchemaType, name string) string {
	short := func(fullName string) string { return strings.ToLower(fullName[strings.LastIndex(fullName, ".")+1:]) }
	wanted := short(name)
	if wanted == "" {
		return "; list_message_types shows the loaded ones"
	}
	var same, longer, packaged []string
	for _, m := range all {
		switch {
		case short(m.FullName) == wanted:
			same = append(same, m.FullName)
		case strings.Contains(short(m.FullName), wanted):
			longer = append(longer, m.FullName)
		case strings.Contains(strings.ToLower(m.FullName), wanted):
			packaged = append(packaged, m.FullName)
		}
	}
	similar := slices.Compact(slices.Concat(same, longer, packaged))
	if len(similar) == 0 {
		return "; list_message_types shows the loaded ones"
	}
	return "; similar: " + strings.Join(similar[:min(len(similar), maxTypeSuggestions)], ", ")
}
