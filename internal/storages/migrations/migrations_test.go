// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package migrations_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/migrations"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"

	bookmarks "github.com/dmit-4884/natscope/internal/storages/bookmarks/sqlite/sqlcgen"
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
		"bookmarks": func(q *planner) error {
			_, err := bookmarks.New(q).ListBookmarks(t.Context(), "c")
			return err
		},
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

// openWith opens a database at path the way a version with only the named migrations did.
func openWith(t *testing.T, path string, names ...string) *sqlitedb.DB {
	t.Helper()
	before := fstest.MapFS{}
	for _, name := range names {
		text, err := migrations.FS.ReadFile(name)
		require.NoError(t, err)
		before[name] = &fstest.MapFile{Data: text}
	}
	db, err := sqlitedb.Open(t.Context(), path, before)
	require.NoError(t, err)
	return db
}

// TestValuesWithinRules_Settings opens a database whose settings came past the settings page.
func TestValuesWithinRules_Settings(t *testing.T) {
	t.Parallel()
	for name, tt := range map[string]struct{ stored, want [5]*int64 }{
		"too large":     {[5]*int64{new(int64(10_000)), new(int64(1 << 30)), new(int64(1 << 30)), new(int64(8)), new(int64(3600))}, [5]*int64{new(int64(500)), new(int64(64 << 20)), new(int64(10_000_000)), nil, new(int64(300))}},
		"zero":          {[5]*int64{new(int64(0)), new(int64(0)), new(int64(0)), new(int64(0)), new(int64(0))}, [5]*int64{nil, new(int64(0)), nil, nil, nil}},
		"smallest":      {[5]*int64{new(int64(1)), new(int64(0)), new(int64(1)), new(int64(2)), new(int64(1))}, [5]*int64{new(int64(1)), new(int64(0)), new(int64(1)), new(int64(2)), new(int64(1))}},
		"within bounds": {[5]*int64{new(int64(75)), new(int64(4096)), new(int64(50_000)), new(int64(4)), new(int64(10))}, [5]*int64{new(int64(75)), new(int64(4096)), new(int64(50_000)), new(int64(4)), new(int64(10))}},
		"unset":         {},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "natscope.db")
			db := openWith(t, path, "000001_init.sql", "000002_drop_subscription_mode.sql", "000003_bookmarks.sql")
			_, err := db.Queryer(t.Context()).ExecContext(t.Context(), `INSERT INTO settings (id, default_page_size, max_payload_bytes_in_list,
				export_range_limit, json_indent_size, publish_timeout_sec, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?, 0, 0)`,
				tt.stored[0], tt.stored[1], tt.stored[2], tt.stored[3], tt.stored[4])
			require.NoError(t, err)
			require.NoError(t, db.Close())

			db, err = sqlitedb.Open(t.Context(), path, migrations.FS)
			require.NoError(t, err)
			defer db.Close()
			var got [5]*int64
			rows, err := db.Queryer(t.Context()).QueryContext(t.Context(), `SELECT default_page_size, max_payload_bytes_in_list,
				export_range_limit, json_indent_size, publish_timeout_sec FROM settings`)
			require.NoError(t, err)
			defer rows.Close()
			require.True(t, rows.Next())
			require.NoError(t, rows.Scan(&got[0], &got[1], &got[2], &got[3], &got[4]))
			require.NoError(t, rows.Err())
			assert.Equal(t, tt.want, got)
		})
	}
}

// TestValuesWithinRules_OneEmptyPathIsNone opens a database with sources saved in a form without paths.
func TestValuesWithinRules_OneEmptyPathIsNone(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "natscope.db")
	db := openWith(t, path, "000001_init.sql", "000002_drop_subscription_mode.sql", "000003_bookmarks.sql")
	exec := func(query string, args ...any) {
		_, err := db.Queryer(t.Context()).ExecContext(t.Context(), query, args...)
		require.NoError(t, err)
	}
	for id, lists := range map[string][3]string{"blank": {`[""]`, `[""]`, "\x01"}, "set": {`["gen"]`, `[""]`, "gen\x01"}} {
		exec(`INSERT INTO proto_sources (id, name, source_type, enabled, repository, watcher_enabled, import_roots, exclude_prefixes, created_at, updated_at)
			VALUES (?, ?, 'git', 1, '', 0, ?, ?, 0, 0)`, id, id, lists[0], lists[1])
		exec(`INSERT INTO proto_schemas (source_id, revision, fingerprint, message_types, target_files, compile_settings, files_digest, compiled_at, descriptor_set)
			VALUES (?, 'r', 'f', '[]', '[]', ?, '', 0, x'00')`, id, lists[2])
	}
	require.NoError(t, db.Close())

	db, err := sqlitedb.Open(t.Context(), path, migrations.FS)
	require.NoError(t, err)
	defer db.Close()
	rows, err := db.Queryer(t.Context()).QueryContext(t.Context(), `SELECT id, import_roots, exclude_prefixes, compile_settings
		FROM proto_sources JOIN proto_schemas ON source_id = id`)
	require.NoError(t, err)
	defer rows.Close()
	got := map[string][3]string{}
	for rows.Next() {
		var id string
		var lists [3]string
		require.NoError(t, rows.Scan(&id, &lists[0], &lists[1], &lists[2]))
		got[id] = lists
	}
	require.NoError(t, rows.Err())
	assert.Equal(t, map[string][3]string{"blank": {`[]`, `[]`, ""}, "set": {`["gen"]`, `[]`, "gen\x01"}}, got)
}

// TestBookmarks_KeepsTheHeaders opens a database of the version before, where a header had one value.
func TestBookmarks_KeepsTheHeaders(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "natscope.db")
	db := openWith(t, path, "000001_init.sql", "000002_drop_subscription_mode.sql")
	for id, headers := range map[string]string{"a": `{"X-Trace":"1, 2","b":""}`, "b": `{}`} {
		_, err := db.Queryer(t.Context()).ExecContext(t.Context(), `INSERT INTO publish_history
			(id, connection_url, stream, subject, encoding_type, message_type, payload, payload_truncated, payload_size, success, duplicate, headers, created_at)
			VALUES (?, '', '', '', '', '', '', 0, 0, 1, 0, ?, 0)`, id, headers)
		require.NoError(t, err)
		_, err = db.Queryer(t.Context()).ExecContext(t.Context(), `INSERT INTO templates
			(id, name, subject, message_type, data, headers, wildcards, created_at, updated_at) VALUES (?, ?, '', '', '', ?, '[]', 0, 0)`, id, id, headers)
		require.NoError(t, err)
	}
	require.NoError(t, db.Close())

	db, err := sqlitedb.Open(t.Context(), path, migrations.FS)
	require.NoError(t, err)
	defer db.Close()
	entries, err := history.New(db.Queryer(t.Context())).PageEntries(t.Context(), history.PageEntriesParams{AfterKey: 1, PageSize: 10})
	require.NoError(t, err)
	require.Len(t, entries, 2)
	assert.Empty(t, entries[0].Headers)
	assert.Equal(t, sqlitedb.StringLists{"X-Trace": {"1, 2"}, "b": {""}}, entries[1].Headers)

	stored, err := templates.New(db.Queryer(t.Context())).PageTemplates(t.Context(), templates.PageTemplatesParams{AfterKey: 1, PageSize: 10})
	require.NoError(t, err)
	require.Len(t, stored, 2)
	assert.Empty(t, stored[0].Headers)
	assert.Equal(t, sqlitedb.StringLists{"X-Trace": {"1, 2"}, "b": {""}}, stored[1].Headers)
}
