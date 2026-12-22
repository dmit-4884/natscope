// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb_test

import (
	"context"
	"encoding/base64"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
)

// items lists the items table by position.
func items(db *sqlitedb.DB) sqlitedb.Listing[sqlitedb.Position] {
	return sqlitedb.Listing[sqlitedb.Position]{
		Name: "items",
		Rows: func(ctx context.Context, after sqlitedb.Position, limit int64) ([]sqlitedb.Position, error) {
			rows, err := db.Queryer(ctx).QueryContext(ctx, `SELECT position, id FROM items WHERE (position, id) < (?, ?)
				ORDER BY position DESC, id DESC LIMIT ?`, after.SortKey, after.ID, limit)
			if err != nil {
				return nil, err
			}
			defer rows.Close()
			var out []sqlitedb.Position
			for rows.Next() {
				var row sqlitedb.Position
				if err := rows.Scan(&row.SortKey, &row.ID); err != nil {
					return nil, err
				}
				out = append(out, row)
			}
			return out, rows.Err()
		},
		Count: func(ctx context.Context) (count int64, err error) {
			err = db.Queryer(ctx).QueryRowContext(ctx, "SELECT count(*) FROM items").Scan(&count)
			return count, err
		},
		Position: func(row sqlitedb.Position) sqlitedb.Position { return row },
	}
}

func TestListing_WalksPagesNewestFirst(t *testing.T) {
	t.Parallel()
	db := openItems(t)
	// Two rows share each sort key, so the id has to break the tie.
	for i := range 6 {
		insertItem(t, db, strconv.Itoa(i), int64(i/2))
	}

	for _, size := range []int64{1, 2, 3, 4, 6, 7} {
		var seen []string
		in := &entities.ListBase{Limit: &size}
		for {
			page, err := items(db).Page(t.Context(), in)
			require.NoError(t, err)
			require.LessOrEqual(t, int64(len(page.Items)), size)
			for _, row := range page.Items {
				seen = append(seen, row.ID)
			}
			if page.NextCursor == nil {
				break
			}
			in.Cursor = *page.NextCursor
		}
		assert.Equal(t, []string{"5", "4", "3", "2", "1", "0"}, seen, "page size %d", size)
	}
}

func TestListing_CountsOnRequest(t *testing.T) {
	t.Parallel()
	db := openItems(t)
	insertItem(t, db, "a", 1)
	insertItem(t, db, "b", 2)

	page, err := items(db).Page(t.Context(), &entities.ListBase{Limit: new(int64(1))})
	require.NoError(t, err)
	assert.Nil(t, page.Total)

	page, err = items(db).Page(t.Context(), &entities.ListBase{Limit: new(int64(1)), IncludeTotalCount: true})
	require.NoError(t, err)
	assert.Equal(t, new(int64(2)), page.Total)
}

func TestListing_RejectsForeignCursor(t *testing.T) {
	t.Parallel()
	encode := func(raw string) string { return base64.RawURLEncoding.EncodeToString([]byte(raw)) }

	tests := map[string]string{
		"not base64":            "%%%",
		"no separator":          encode("12"),
		"no id":                 encode("items\x1f12"),
		"sort key not a number": encode("items\x1fabc\x1fid"),
		"of another listing":    encode("things\x1f12\x1fid"),
	}
	for name, cursor := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, err := sqlitedb.Listing[sqlitedb.Position]{Name: "items"}.Page(t.Context(), &entities.ListBase{Cursor: cursor})
			require.ErrorIs(t, err, errs.ErrInvalidListCursor)
		})
	}
}
