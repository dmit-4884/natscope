// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb_test

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
)

func TestErrors_Translate(t *testing.T) {
	t.Parallel()
	named := sqlitedb.Errors{
		NotFound:      errors.New("no such item"),
		Duplicate:     errors.New("name taken"),
		MissingParent: errors.New("no such parent"),
	}
	exec := func(query string, args ...any) func(*testing.T, *sqlitedb.DB) error {
		return func(t *testing.T, db *sqlitedb.DB) error {
			t.Helper()
			_, err := db.Queryer(t.Context()).ExecContext(t.Context(), query, args...)
			return err
		}
	}

	tests := []struct {
		name string
		run  func(*testing.T, *sqlitedb.DB) error
		want error
	}{
		{
			name: "no row",
			run: func(t *testing.T, db *sqlitedb.DB) error {
				t.Helper()
				var id string
				return db.Queryer(t.Context()).QueryRowContext(t.Context(), "SELECT id FROM items WHERE id = 'b'").Scan(&id)
			},
			want: named.NotFound,
		},
		{name: "taken name", run: exec(insertNamed, "b", "item a"), want: named.Duplicate},
		{
			name: "missing parent",
			run:  exec("INSERT INTO items VALUES ('b', 'b', 'nobody', 0, '[]', '{}')"),
			want: named.MissingParent,
		},
		{name: "success", run: exec(insertNamed, "b", "b")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			db := openItems(t)
			insertItem(t, db, "a", 1)
			err := tt.run(t, db)
			require.ErrorIs(t, named.Translate(err), tt.want)
			require.Equal(t, err, sqlitedb.Errors{}.Translate(err), "a storage without names keeps the database error")
		})
	}
}

// TestFileErrors checks the names of what happens to the database file itself.
func TestFileErrors(t *testing.T) {
	t.Parallel()
	const count = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000000) SELECT count(*) FROM n"

	t.Run("full", func(t *testing.T) {
		t.Parallel()
		db := openItems(t)
		_, err := db.Queryer(t.Context()).ExecContext(t.Context(), "PRAGMA max_page_count = 1")
		require.NoError(t, err)
		_, err = db.Queryer(t.Context()).ExecContext(t.Context(),
			"INSERT INTO items VALUES ('big', 'big', NULL, 0, '[]', json_quote(hex(zeroblob(100000))))")
		require.ErrorIs(t, err, sqlitedb.ErrFull)
	})

	t.Run("interrupted", func(t *testing.T) {
		t.Parallel()
		db := openItems(t)
		ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
		defer cancel()
		var rows int64
		err := db.Queryer(ctx).QueryRowContext(ctx, count).Scan(&rows)
		require.ErrorIs(t, err, sqlitedb.ErrInterrupted)
	})

	t.Run("damaged", func(t *testing.T) {
		t.Parallel()
		path := filepath.Join(t.TempDir(), "test.db")
		db := openAt(t, path, script(createItems))
		for i := range 500 {
			insertItem(t, db, strconv.Itoa(i), int64(i))
		}
		require.NoError(t, db.Close())
		damagePages(t, path)

		db = openAt(t, path, script(createItems))
		t.Cleanup(func() { _ = db.Close() })
		var size int64
		err := db.Queryer(t.Context()).QueryRowContext(t.Context(), "SELECT sum(length(name)) FROM items").Scan(&size)
		require.ErrorIs(t, err, sqlitedb.ErrDamaged)
	})
}

// damagePages overwrites the second half of a file, which leaves the schema readable.
func damagePages(t *testing.T, path string) {
	t.Helper()
	content, err := os.ReadFile(path)
	require.NoError(t, err)
	for i := len(content) / 2; i < len(content); i++ {
		content[i] = 0xff
	}
	require.NoError(t, os.WriteFile(path, content, 0o600))
}

func TestErrors_RequireRow(t *testing.T) {
	t.Parallel()
	named := sqlitedb.Errors{NotFound: errors.New("no such item")}

	require.NoError(t, named.RequireRow(1, nil))
	require.ErrorIs(t, named.RequireRow(0, nil), named.NotFound)
	require.ErrorIs(t, named.RequireRow(0, sql.ErrConnDone), sql.ErrConnDone)
}
