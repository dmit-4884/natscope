// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package templates is the storage contract for message templates.
package templates

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Storage keeps message templates.
type Storage interface {
	// Save stores templates in place of the ones with the same ids, all of them or none.
	Save(ctx context.Context, templates ...*entities.MessageTemplate) error

	// ReplaceAll makes templates the only ones, all at once, and returns how many there were before.
	ReplaceAll(ctx context.Context, templates entities.MessageTemplates) (int64, error)

	// Get returns a template; errs.ErrMessageTemplateNotFound when there is none.
	Get(ctx context.Context, id string) (*entities.MessageTemplate, error)

	// Update applies mutate to a template in one transaction; errs.ErrMessageTemplateNotFound when there is none.
	Update(ctx context.Context, id string, mutate func(existing *entities.MessageTemplate)) (*entities.MessageTemplate, error)

	// List returns one page of templates, last updated first.
	List(ctx context.Context, in *entities.MessageTemplatesList) (*entities.List[entities.MessageTemplates], error)

	// ListAll returns every template in the order of their last updates.
	ListAll(ctx context.Context) (entities.MessageTemplates, error)

	// Delete removes a template; errs.ErrMessageTemplateNotFound when there is none.
	Delete(ctx context.Context, id string) error

	// DeleteAll removes every template and returns how many there were.
	DeleteAll(ctx context.Context) (int64, error)
}
