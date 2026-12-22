// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/history/sqlite/sqlcgen"
)

// toEntry maps a row; nobody changes an entry, so it was last updated when it was created.
func toEntry(r sqlcgen.EntryRow) *entities.PublishHistory {
	createdAt := time.UnixMilli(r.CreatedAt).UTC()
	return &entities.PublishHistory{
		Id:               r.ID,
		CreatedAt:        createdAt,
		UpdatedAt:        createdAt,
		ConnectionID:     r.ConnectionID,
		ConnectionURL:    r.ConnectionUrl,
		Stream:           r.Stream,
		Subject:          r.Subject,
		SubjectPattern:   r.SubjectPattern,
		EncodingType:     entities.EncodingType(r.EncodingType),
		MessageType:      r.MessageType,
		PayloadJSON:      r.Payload,
		PayloadTruncated: r.PayloadTruncated,
		PayloadSize:      r.PayloadSize,
		Sequence:         r.Sequence,
		Success:          r.Success,
		Duplicate:        r.Duplicate,
		Headers:          r.Headers,
		Error:            r.Error,
	}
}

func fromEntry(h *entities.PublishHistory) sqlcgen.InsertEntryParams {
	return sqlcgen.InsertEntryParams{
		ID:               h.Id,
		ConnectionID:     h.ConnectionID,
		ConnectionUrl:    h.ConnectionURL,
		Stream:           h.Stream,
		Subject:          h.Subject,
		SubjectPattern:   h.SubjectPattern,
		EncodingType:     string(h.EncodingType),
		MessageType:      h.MessageType,
		Payload:          h.PayloadJSON,
		PayloadTruncated: h.PayloadTruncated,
		PayloadSize:      h.PayloadSize,
		Sequence:         h.Sequence,
		Success:          h.Success,
		Duplicate:        h.Duplicate,
		Headers:          h.Headers,
		Error:            h.Error,
		CreatedAt:        h.CreatedAt.UnixMilli(),
	}
}
