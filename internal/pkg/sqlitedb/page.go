// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb

import (
	"context"
	"encoding/base64"
	"math"
	"strconv"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// cursorSeparator stands between the sort key and the id inside a cursor.
const cursorSeparator = "\x1f"

// Position is the place of a row in a listing: newest sort key first, then highest id.
type Position struct {
	SortKey int64
	ID      string
}

// start precedes every row.
var start = Position{SortKey: math.MaxInt64}

// Listing reads the rows of a table newest first.
type Listing[R any] struct {
	// Rows returns up to limit rows that follow after.
	Rows func(ctx context.Context, after Position, limit int64) ([]R, error)
	// Count returns how many rows there are on every page together.
	Count func(ctx context.Context) (int64, error)
	// Position tells where a row stands.
	Position func(row R) Position
}

// Page returns the page in asks for; errs.ErrInvalidListCursor when its cursor is not one Page made.
func (l Listing[R]) Page(ctx context.Context, in *entities.ListBase) (*entities.List[[]R], error) {
	after, err := parseCursor(in.Cursor)
	if err != nil {
		return nil, err
	}
	// The row past the limit tells whether another page follows.
	limit := in.GetLimit()
	rows, err := l.Rows(ctx, after, limit+1)
	if err != nil {
		return nil, err
	}
	page := &entities.List[[]R]{Items: rows}
	if int64(len(rows)) > limit {
		page.Items = rows[:limit]
		page.NextCursor = new(l.Position(rows[limit-1]).cursor())
	}
	if in.IncludeTotalCount {
		total, err := l.Count(ctx)
		if err != nil {
			return nil, err
		}
		page.Total = &total
	}
	return page, nil
}

// cursor encodes the position for a client, which treats it as opaque.
func (p Position) cursor() string {
	return base64.RawURLEncoding.EncodeToString([]byte(strconv.FormatInt(p.SortKey, 10) + cursorSeparator + p.ID))
}

func parseCursor(cursor string) (Position, error) {
	if cursor == "" {
		return start, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return Position{}, errs.ErrInvalidListCursor
	}
	key, id, found := strings.Cut(string(raw), cursorSeparator)
	sortKey, err := strconv.ParseInt(key, 10, 64)
	if err != nil || !found {
		return Position{}, errs.ErrInvalidListCursor
	}
	return Position{SortKey: sortKey, ID: id}, nil
}
