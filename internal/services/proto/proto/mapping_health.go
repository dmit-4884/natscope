// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// MappingHealth computes resolvability state for the given mapping ids.
func (s *Service) MappingHealth(ctx context.Context, ids []string) ([]entities.SubjectMappingHealth, error) {
	out := make([]entities.SubjectMappingHealth, len(ids))
	for i, id := range ids {
		problem, err := s.mappingProblem(ctx, id)
		if err != nil {
			return nil, err
		}
		out[i] = entities.SubjectMappingHealth{Id: id, Health: healthOf(problem)}
		if problem != nil {
			out[i].Detail = problem.Error()
		}
	}
	return out, nil
}

// mappingProblem tells why payloads do not decode through a mapping, nil when they do.
func (s *Service) mappingProblem(ctx context.Context, id string) (problem, err error) {
	m, err := s.mappingsService.Get(ctx, id)
	if errors.Is(err, errs.ErrMappingNotFound) {
		return &errs.SchemaError{Description: "This mapping was deleted.", Cause: err}, nil
	}
	if err != nil {
		return nil, err
	}
	snap, err := s.resolveDescriptorForMapping(ctx, m)
	if schemaErr, _ := errors.AsType[*errs.SchemaError](err); schemaErr != nil {
		return err, nil
	}
	if err != nil {
		return nil, err
	}
	if _, ok := snap.Schema.Messages[m.MessageType]; !ok {
		return typeMissing(snap, m.MessageType), nil
	}
	return nil, nil //nolint:nilnil // no problem is what a healthy mapping has
}

func healthOf(problem error) entities.MappingHealth {
	switch {
	case problem == nil:
		return entities.MappingHealthOK
	case errors.Is(problem, errs.ErrMappingNotFound):
		return entities.MappingHealthMappingMissing
	case errors.Is(problem, errs.ErrMappingSourceNotFound):
		return entities.MappingHealthSourceMissing
	case errors.Is(problem, errs.ErrMappingSourceDisabled):
		return entities.MappingHealthSourceDisabled
	case errors.Is(problem, errs.ErrMappingSelectionMissing):
		return entities.MappingHealthSelectionMissing
	case errors.Is(problem, errs.ErrProtoMessageNotFound):
		return entities.MappingHealthTypeMissing
	default:
		return entities.MappingHealthDescriptorMissing
	}
}
