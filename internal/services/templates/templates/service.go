// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package templates

import (
	"context"
	"errors"
	"log/slog"
	"strings"

	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	slogx "github.com/altessa-s/go-slogx"
	templatessvc "github.com/dmit-4884/natscope/internal/services/templates"
	storage "github.com/dmit-4884/natscope/internal/storages/templates"
)

// Service implements templates.Service over a generic Storage.
type Service struct {
	storage storage.Storage
	logger  *slog.Logger
}

// New creates a new templates Service.
func New(st storage.Storage) *Service {
	return &Service{
		storage: st,
		logger:  slog.Default().With(slogx.Module("service:templates")),
	}
}

// Create creates a new template.
func (s *Service) Create(
	ctx context.Context,
	in *entities.MessageTemplateCreate,
) (*entities.MessageTemplate, error) {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	// Re-check after the trim normalizer; min_len only sees the raw name.
	if strings.TrimSpace(in.Name) == "" {
		return nil, errs.ErrMessageTemplateNameRequired
	}

	t := convert.Convert(in, entities.MessageTemplateNew())

	if err := s.storage.Save(ctx, t); err != nil {
		s.logger.ErrorContext(ctx, "failed to save template",
			slog.String("name", in.Name),
			slogx.Error(err))
		return nil, err
	}
	s.logger.InfoContext(ctx, "template created",
		slog.String("id", t.Id),
		slog.String("name", t.Name))
	return t, nil
}

// Get retrieves a template by id.
func (s *Service) Get(ctx context.Context, id string) (*entities.MessageTemplate, error) {
	return s.storage.Get(ctx, id)
}

// Update applies a partial update to an existing template.
func (s *Service) Update(
	ctx context.Context,
	in *entities.MessageTemplateUpdate,
) (*entities.MessageTemplate, error) {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	// UpdateTemplate has no min_len on name, so this is the only guard.
	if in.Name != nil && strings.TrimSpace(*in.Name) == "" {
		return nil, errs.ErrMessageTemplateNameRequired
	}

	updated, err := s.storage.Update(ctx, in.Id, func(existing *entities.MessageTemplate) {
		existing.ApplyUpdate(in)
	})
	if err != nil {
		s.logger.ErrorContext(ctx, "failed to update template",
			slog.String("id", in.Id),
			slogx.Error(err))
		return nil, err
	}
	return updated, nil
}

// List returns templates with cursor-based pagination.
func (s *Service) List(
	ctx context.Context,
	in *entities.MessageTemplatesList,
) (*entities.List[entities.MessageTemplates], error) {
	return s.storage.List(ctx, in)
}

// ListAll returns every template in the order of their last updates.
func (s *Service) ListAll(ctx context.Context) (entities.MessageTemplates, error) {
	return s.storage.ListAll(ctx)
}

// Delete removes a template.
func (s *Service) Delete(ctx context.Context, id string) error {
	if err := s.storage.Delete(ctx, id); err != nil {
		if errors.Is(err, errs.ErrMessageTemplateNotFound) {
			s.logger.DebugContext(ctx, "delete template: not found", slog.String("id", id))
			return err
		}
		s.logger.ErrorContext(ctx, "failed to delete template",
			slog.String("id", id),
			slogx.Error(err))
		return err
	}
	s.logger.InfoContext(ctx, "template deleted", slog.String("id", id))
	return nil
}

// BulkCreate creates a template for every item, or none when one of them is refused.
func (s *Service) BulkCreate(ctx context.Context, in []*entities.MessageTemplateCreate) (int, error) {
	templates := make(entities.MessageTemplates, len(in))
	for i, item := range in {
		_ = normalize.Normalize(item) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO
		if item.Name == "" {
			return 0, errs.ErrMessageTemplateNameRequired
		}
		templates[i] = convert.Convert(item, entities.MessageTemplateNew())
	}
	if err := s.storage.SaveAll(ctx, templates); err != nil {
		s.logger.ErrorContext(ctx, "failed to create templates",
			slog.Int("count", len(templates)),
			slogx.Error(err))
		return 0, err
	}
	s.logger.InfoContext(ctx, "templates created", slog.Int("count", len(templates)))
	return len(templates), nil
}

// DeleteAll removes every stored template.
func (s *Service) DeleteAll(ctx context.Context) (int64, error) {
	n, err := s.storage.DeleteAll(ctx)
	if err != nil {
		s.logger.ErrorContext(ctx, "failed to delete all templates", slogx.Error(err))
		return 0, err
	}
	s.logger.InfoContext(ctx, "templates cleared", slog.Int64("deleted", n))
	return n, nil
}

// Compile-time interface check.
var _ templatessvc.Service = (*Service)(nil)
