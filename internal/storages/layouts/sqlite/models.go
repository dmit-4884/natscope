// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/storages/layouts/sqlite/sqlcgen"
)

func toLayout(r sqlcgen.LayoutRow) *entities.SidebarLayout {
	return &entities.SidebarLayout{
		ConnectionID: r.ConnectionID,
		Streams:      entities.SectionLayout{Pinned: r.StreamsPinned, Order: r.StreamsOrder},
		KV:           entities.SectionLayout{Pinned: r.KvPinned, Order: r.KvOrder},
		Objects:      entities.SectionLayout{Pinned: r.ObjectsPinned, Order: r.ObjectsOrder},
		UpdatedAt:    time.UnixMilli(r.UpdatedAt).UTC(),
	}
}

func fromLayout(l *entities.SidebarLayout) sqlcgen.PutLayoutParams {
	return sqlcgen.PutLayoutParams{
		ConnectionID:  l.ConnectionID,
		StreamsPinned: l.Streams.Pinned,
		StreamsOrder:  l.Streams.Order,
		KvPinned:      l.KV.Pinned,
		KvOrder:       l.KV.Order,
		ObjectsPinned: l.Objects.Pinned,
		ObjectsOrder:  l.Objects.Order,
		UpdatedAt:     l.UpdatedAt.UnixMilli(),
	}
}
