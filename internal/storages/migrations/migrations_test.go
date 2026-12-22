// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package migrations_test

import (
	"context"
	"database/sql"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"

	connections "github.com/dmit-4884/natscope/internal/storages/connections/sqlite/sqlcgen"
	history "github.com/dmit-4884/natscope/internal/storages/history/sqlite/sqlcgen"
	mappings "github.com/dmit-4884/natscope/internal/storages/mappings/sqlite/sqlcgen"
	sources "github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite/sqlcgen"
	templates "github.com/dmit-4884/natscope/internal/storages/templates/sqlite/sqlcgen"
)

// planner records how SQLite would run a query.
type planner struct {
	sqlitedb.Queryer
	steps []string
}

func (p *planner) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	rows, err := p.Queryer.QueryContext(ctx, "EXPLAIN QUERY PLAN "+query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, parent, unused int
		var step string
		if err := rows.Scan(&id, &parent, &unused, &step); err != nil {
			return nil, err
		}
		p.steps = append(p.steps, step)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return p.Queryer.QueryContext(ctx, query, args...)
}

// TestPages_ReadTheirIndex keeps a page from reading or sorting its whole table.
func TestPages_ReadTheirIndex(t *testing.T) {
	t.Parallel()
	db := storagetest.Open(t)

	tests := map[string]func(q *planner) error{
		"connections": func(q *planner) error {
			_, err := connections.New(q).PageConnections(t.Context(), connections.PageConnectionsParams{})
			return err
		},
		"publish_history": func(q *planner) error {
			_, err := history.New(q).PageEntries(t.Context(), history.PageEntriesParams{Stream: new("ORDERS")})
			return err
		},
		"mappings": func(q *planner) error {
			_, err := mappings.New(q).PageMappings(t.Context(), mappings.PageMappingsParams{})
			return err
		},
		"proto_sources": func(q *planner) error {
			_, err := sources.New(q).PageSources(t.Context(), sources.PageSourcesParams{})
			return err
		},
		"templates": func(q *planner) error {
			_, err := templates.New(q).PageTemplates(t.Context(), templates.PageTemplatesParams{})
			return err
		},
	}
	for table, page := range tests {
		q := &planner{Queryer: db.Queryer(t.Context())}
		require.NoError(t, page(q))
		require.Len(t, q.steps, 1, table)
		assert.Contains(t, q.steps[0], "USING INDEX "+table+"_newest")
	}
}
