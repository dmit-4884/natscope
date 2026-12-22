// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/templates/sqlite/sqlcgen"
)

func toTemplate(r sqlcgen.TemplateRow) *entities.MessageTemplate {
	return &entities.MessageTemplate{
		Id:          r.ID,
		CreatedAt:   time.UnixMilli(r.CreatedAt).UTC(),
		UpdatedAt:   time.UnixMilli(r.UpdatedAt).UTC(),
		Name:        r.Name,
		Subject:     r.Subject,
		MessageType: r.MessageType,
		Data:        r.Data,
		Headers:     r.Headers,
		Wildcards:   r.Wildcards,
	}
}

func fromTemplate(t *entities.MessageTemplate) sqlcgen.PutTemplateParams {
	return sqlcgen.PutTemplateParams{
		ID:          t.Id,
		Name:        t.Name,
		Subject:     t.Subject,
		MessageType: t.MessageType,
		Data:        t.Data,
		Headers:     t.Headers,
		Wildcards:   t.Wildcards,
		CreatedAt:   t.CreatedAt.UnixMilli(),
		UpdatedAt:   t.UpdatedAt.UnixMilli(),
	}
}
