// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"

	"github.com/altessa-s/go-atlas-core/types/ptr"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/bsr"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"
)

func (s *Service) bsrRefs(ctx context.Context, src *entities.ProtoSource) ([]entities.ProtoRef, error) {
	m, err := bsr.ParseModule(src.Repository)
	if err != nil {
		return nil, err
	}
	token := ptr.Unwrap(src.Token)
	defaultLabel, err := s.bsrRegistry.DefaultLabel(ctx, m, token)
	if err != nil {
		return nil, err
	}
	labels, err := s.bsrRegistry.ListLabels(ctx, m, token)
	if err != nil {
		return nil, err
	}
	refs := make([]entities.ProtoRef, 0, len(labels))
	for _, l := range labels {
		ref := entities.ProtoRef{Name: l.Name, Kind: entities.RefKindLabel, Revision: l.CommitID}
		if l.Name == defaultLabel {
			refs = append([]entities.ProtoRef{ref}, refs...)
			continue
		}
		refs = append(refs, ref)
	}
	return refs, nil
}

func (s *Service) resolveBSRRef(ctx context.Context, src *entities.ProtoSource, ref string) (entities.ProtoRef, error) {
	m, err := bsr.ParseModule(src.Repository)
	if err != nil {
		return entities.ProtoRef{}, err
	}
	commit, err := s.bsrRegistry.ResolveRef(ctx, m, ptr.Unwrap(src.Token), ref)
	if err != nil {
		return entities.ProtoRef{}, err
	}
	kind := entities.RefKindLabel
	if bsr.IsCommitID(ref) {
		kind = entities.RefKindCommit
	}
	return entities.ProtoRef{Name: ref, Kind: kind, Revision: commit}, nil
}

func (s *Service) buildBSRRevision(ctx context.Context, src *entities.ProtoSource, ref entities.ProtoRef) (*build, error) {
	m, err := bsr.ParseModule(src.Repository)
	if err != nil {
		return nil, err
	}
	schema, err := s.bsrRegistry.Schema(ctx, m, ptr.Unwrap(src.Token), ref.Revision)
	if err != nil {
		return &build{problem: err.Error()}, err
	}
	set, parsed, err := protoutils.NormalizeDescriptorSet(schema.DescriptorSet)
	if err != nil {
		return failedBuild([]entities.CompileDiagnostic{{
			Severity: entities.DiagnosticError,
			Message:  "registry returned a broken descriptor set: " + err.Error(),
		}}, 0), nil
	}
	return buildSet(src.Id, ref.Revision, set, parsed, schema.OwnFiles), nil
}

func (s *Service) validateModule(ctx context.Context, module string, token *string) error {
	m, err := bsr.ParseModule(module)
	if err != nil {
		return err
	}
	_, err = s.bsrRegistry.DefaultLabel(ctx, m, ptr.Unwrap(token))
	return err
}
