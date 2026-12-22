// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package templates

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Service manages templates; implementations must be thread-safe.
type Service interface {
	Create(ctx context.Context, in *entities.MessageTemplateCreate) (*entities.MessageTemplate, error)

	// Get returns errs.ErrMessageTemplateNotFound if absent.
	Get(ctx context.Context, id string) (*entities.MessageTemplate, error)

	// Update applies a partial patch; errs.ErrMessageTemplateNotFound if absent.
	Update(ctx context.Context, in *entities.MessageTemplateUpdate) (*entities.MessageTemplate, error)

	List(ctx context.Context, in *entities.MessageTemplatesList) (*entities.List[entities.MessageTemplates], error)

	// ListAll returns every template in the order of their last updates.
	ListAll(ctx context.Context) (entities.MessageTemplates, error)

	// Delete returns errs.ErrMessageTemplateNotFound if absent.
	Delete(ctx context.Context, id string) error

	// BulkCreate creates a template for every item, or none when one of them is
	// refused; returns how many it created.
	BulkCreate(ctx context.Context, in []*entities.MessageTemplateCreate) (int, error)

	// SaveAll stores templates in place of the ones with the same ids, all of them
	// or none.
	SaveAll(ctx context.Context, templates entities.MessageTemplates) error

	// ReplaceAll makes templates the only ones, all at once, and returns how many
	// there were before.
	ReplaceAll(ctx context.Context, templates entities.MessageTemplates) (int64, error)

	// DeleteAll removes every stored template; returns deleted count.
	DeleteAll(ctx context.Context) (int64, error)
}
