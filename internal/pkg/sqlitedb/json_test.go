// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
)

func TestJSONColumns(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name        string
		tags        sqlitedb.Strings
		headers     sqlitedb.StringMap
		wantTags    sqlitedb.Strings
		wantHeaders sqlitedb.StringMap
	}{
		{name: "nil"},
		{name: "empty", tags: sqlitedb.Strings{}, headers: sqlitedb.StringMap{}},
		{
			name:        "values",
			tags:        sqlitedb.Strings{"b", "a <&> \"quoted\"", ""},
			headers:     sqlitedb.StringMap{"Nats-Msg-Id": "1", "ключ": "значение"},
			wantTags:    sqlitedb.Strings{"b", "a <&> \"quoted\"", ""},
			wantHeaders: sqlitedb.StringMap{"Nats-Msg-Id": "1", "ключ": "значение"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			db := openItems(t)
			q := db.Queryer(t.Context())
			_, err := q.ExecContext(t.Context(), "INSERT INTO items VALUES ('a', 'a', NULL, 0, ?, ?)", tt.tags, tt.headers)
			require.NoError(t, err)

			var tags sqlitedb.Strings
			var headers sqlitedb.StringMap
			require.NoError(t, q.QueryRowContext(t.Context(), "SELECT tags, headers FROM items").Scan(&tags, &headers))
			assert.Equal(t, tt.wantTags, tags)
			assert.Equal(t, tt.wantHeaders, headers)
		})
	}
}

func TestJSONColumns_RejectOtherContent(t *testing.T) {
	t.Parallel()

	var tags sqlitedb.Strings
	require.Error(t, tags.Scan("{}"))
	require.Error(t, tags.Scan(int64(1)))
	var headers sqlitedb.StringMap
	require.Error(t, headers.Scan("not JSON"))
	require.Error(t, headers.Scan(nil))
}
