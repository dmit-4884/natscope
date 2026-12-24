// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb_test

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
)

var errRefused = errors.New("refused")

const insertNamed = "INSERT INTO items VALUES (?, ?, NULL, 0, '[]', '{}')"

func insertIn(ctx context.Context, db *sqlitedb.DB, id string) error {
	_, err := db.Queryer(ctx).ExecContext(ctx, insertNamed, id, id)
	return err
}

func TestWithTransaction(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		run  func(ctx context.Context, db *sqlitedb.DB) error
		want error
		left int
	}{
		{
			name: "commits",
			run:  func(ctx context.Context, db *sqlitedb.DB) error { return insertIn(ctx, db, "a") },
			left: 1,
		},
		{
			name: "rolls back on an error",
			run: func(ctx context.Context, db *sqlitedb.DB) error {
				return errors.Join(insertIn(ctx, db, "a"), errRefused)
			},
			want: errRefused,
		},
		{
			name: "rolls back what a nested transaction wrote",
			run: func(ctx context.Context, db *sqlitedb.DB) error {
				nested := db.WithTransaction(ctx, func(ctx context.Context) error { return insertIn(ctx, db, "a") })
				return errors.Join(nested, errRefused)
			},
			want: errRefused,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			db := openItems(t)
			err := db.WithTransaction(t.Context(), func(ctx context.Context) error { return tt.run(ctx, db) })
			require.ErrorIs(t, err, tt.want)
			assert.Equal(t, tt.left, countItems(t, db))
		})
	}
}

func TestWithTransaction_BelongsToOneDatabase(t *testing.T) {
	t.Parallel()
	first, second := openItems(t), openItems(t)

	err := first.WithTransaction(t.Context(), func(ctx context.Context) error {
		return errors.Join(insertIn(ctx, second, "a"), errRefused)
	})
	require.ErrorIs(t, err, errRefused)
	assert.Equal(t, 1, countItems(t, second), "the other database is outside the transaction")
}

func TestTransact(t *testing.T) {
	t.Parallel()
	db := openItems(t)

	got, err := sqlitedb.Transact(t.Context(), db, func(ctx context.Context) (string, error) {
		return "saved", insertIn(ctx, db, "a")
	})
	require.NoError(t, err)
	assert.Equal(t, "saved", got)

	got, err = sqlitedb.Transact(t.Context(), db, func(context.Context) (string, error) { return "half done", errRefused })
	require.ErrorIs(t, err, errRefused)
	assert.Empty(t, got)
}

func TestWithTransaction_CanceledRequest(t *testing.T) {
	t.Parallel()

	t.Run("does not undo finished work", func(t *testing.T) {
		t.Parallel()
		db := openItems(t)
		ctx, cancel := context.WithCancel(t.Context())
		err := db.WithTransaction(ctx, func(ctx context.Context) error {
			defer cancel()
			return insertIn(ctx, db, "a")
		})
		require.NoError(t, err)
		assert.Equal(t, 1, countItems(t, db))
	})

	t.Run("stops the statements that follow", func(t *testing.T) {
		t.Parallel()
		db := openItems(t)
		ctx, cancel := context.WithCancel(t.Context())
		err := db.WithTransaction(ctx, func(ctx context.Context) error {
			require.NoError(t, insertIn(ctx, db, "a"))
			cancel()
			return insertIn(ctx, db, "b")
		})
		require.ErrorIs(t, err, context.Canceled)
		assert.Zero(t, countItems(t, db))
	})

	t.Run("does not wait for the connection", func(t *testing.T) {
		t.Parallel()
		db := openItems(t)
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		err := db.WithTransaction(ctx, func(context.Context) error { return errRefused })
		require.ErrorIs(t, err, context.Canceled)
	})
}

// TestAfterTransaction checks that what a nested transaction leaves for later waits for the outer one and learns its end.
func TestAfterTransaction(t *testing.T) {
	t.Parallel()
	for name, want := range map[string]error{"a commit": nil, "a rollback": errRefused} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			db := openItems(t)
			var ends []error
			err := db.WithTransaction(t.Context(), func(ctx context.Context) error {
				nested := db.WithTransaction(ctx, func(ctx context.Context) error {
					db.AfterTransaction(ctx, func(ctx context.Context, err error) error {
						ends = append(ends, err)
						_ = countItems(t, db) // the only connection is free again
						return nil
					})
					return insertIn(ctx, db, "a")
				})
				assert.Empty(t, ends, "the outer transaction goes on")
				return errors.Join(nested, want)
			})
			require.ErrorIs(t, err, want)
			require.Len(t, ends, 1)
			require.ErrorIs(t, ends[0], want)
		})
	}
}
