// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb_test

import (
	"database/sql"
	"errors"
	"testing"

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

func TestErrors_RequireRow(t *testing.T) {
	t.Parallel()
	named := sqlitedb.Errors{NotFound: errors.New("no such item")}

	require.NoError(t, named.RequireRow(1, nil))
	require.ErrorIs(t, named.RequireRow(0, nil), named.NotFound)
	require.ErrorIs(t, named.RequireRow(0, sql.ErrConnDone), sql.ErrConnDone)
}
