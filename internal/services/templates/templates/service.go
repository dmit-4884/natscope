// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package templates

import (
	"context"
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
	t := convert.Convert(in, entities.MessageTemplateNew())
	if err := s.SaveAll(ctx, entities.MessageTemplates{t}); err != nil {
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
	return updated, err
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
		return err
	}
	s.logger.InfoContext(ctx, "template deleted", slog.String("id", id))
	return nil
}

// BulkCreate creates a template for every item, or none when one of them is refused.
func (s *Service) BulkCreate(ctx context.Context, in []*entities.MessageTemplateCreate) (int, error) {
	templates := make(entities.MessageTemplates, len(in))
	for i, item := range in {
		templates[i] = convert.Convert(item, entities.MessageTemplateNew())
	}
	return len(templates), s.SaveAll(ctx, templates)
}

// SaveAll stores templates in place of the ones with the same ids, all of them or none.
func (s *Service) SaveAll(ctx context.Context, templates entities.MessageTemplates) error {
	if err := checkAll(templates); err != nil {
		return err
	}
	return s.storage.Save(ctx, templates...)
}

// ReplaceAll makes templates the only ones and returns how many there were before.
func (s *Service) ReplaceAll(ctx context.Context, templates entities.MessageTemplates) (int64, error) {
	if err := checkAll(templates); err != nil {
		return 0, err
	}
	return s.storage.ReplaceAll(ctx, templates)
}

// checkAll normalizes templates and refuses one without a name; the contract checks the name before it is trimmed.
func checkAll(templates entities.MessageTemplates) error {
	for _, t := range templates {
		_ = normalize.Normalize(t) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed entity
		if t.Name == "" {
			return errs.ErrMessageTemplateNameRequired
		}
	}
	return nil
}

// DeleteAll removes every stored template.
func (s *Service) DeleteAll(ctx context.Context) (int64, error) {
	n, err := s.storage.DeleteAll(ctx)
	if err != nil {
		return 0, err
	}
	s.logger.InfoContext(ctx, "templates cleared", slog.Int64("deleted", n))
	return n, nil
}

// Compile-time interface check.
var _ templatessvc.Service = (*Service)(nil)
