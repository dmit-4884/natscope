// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
)

const createItems = `
CREATE TABLE items (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    parent_id TEXT REFERENCES items ON DELETE CASCADE,
    position INTEGER NOT NULL,
    tags TEXT NOT NULL,
    headers TEXT NOT NULL
) STRICT;
`

// script builds a migration set in which the n-th file is the n-th migration.
func script(files ...string) fstest.MapFS {
	names := []string{"000001_first.sql", "000002_second.sql", "000003_third.sql"}
	out := fstest.MapFS{}
	for i, text := range files {
		out[names[i]] = &fstest.MapFile{Data: []byte(text)}
	}
	return out
}

func openAt(t *testing.T, path string, migrations fstest.MapFS) *sqlitedb.DB {
	t.Helper()
	db, err := sqlitedb.Open(t.Context(), path, migrations)
	require.NoError(t, err)
	return db
}

func openItems(t *testing.T) *sqlitedb.DB {
	t.Helper()
	db := openAt(t, filepath.Join(t.TempDir(), "test.db"), script(createItems))
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	return db
}

func insertItem(t *testing.T, db *sqlitedb.DB, id string, position int64) {
	t.Helper()
	_, err := db.Queryer(t.Context()).ExecContext(t.Context(),
		"INSERT INTO items VALUES (?, ?, NULL, ?, '[]', '{}')", id, "item "+id, position)
	require.NoError(t, err)
}

func countItems(t *testing.T, db *sqlitedb.DB) int {
	t.Helper()
	var count int
	require.NoError(t, db.Queryer(t.Context()).QueryRowContext(t.Context(), "SELECT count(*) FROM items").Scan(&count))
	return count
}

func TestOpen_KeepsDataAcrossRestarts(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")

	db := openAt(t, path, script(createItems))
	insertItem(t, db, "a", 1)
	require.NoError(t, db.Close())

	db = openAt(t, path, script(createItems))
	assert.Equal(t, 1, countItems(t, db))
	require.NoError(t, db.Close())
}

// TestClose_WaitsForTheTransactionThatRuns closes a database in the middle of a transaction: one file holds everything
// afterwards, as a backup needs it.
func TestClose_WaitsForTheTransactionThatRuns(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")
	db := openAt(t, path, script(createItems))
	began, saved := make(chan struct{}), make(chan error, 1)
	go func() {
		saved <- db.WithTransaction(t.Context(), func(ctx context.Context) error {
			close(began)
			time.Sleep(200 * time.Millisecond)
			_, err := db.Queryer(ctx).ExecContext(ctx, "INSERT INTO items VALUES ('a', 'item a', NULL, 1, '[]', '{}')")
			return err
		})
	}()
	<-began

	require.NoError(t, db.Close())

	files, err := os.ReadDir(filepath.Dir(path))
	require.NoError(t, err)
	assert.Len(t, files, 1, "the log is merged into the database")
	require.NoError(t, <-saved)
	_, err = db.Queryer(t.Context()).ExecContext(t.Context(), "DELETE FROM items")
	require.Error(t, err, "nothing changes a closed database")

	db = openAt(t, path, script(createItems))
	assert.Equal(t, 1, countItems(t, db))
	require.NoError(t, db.Close())
}

func TestOpen_AppliesOnlyNewMigrations(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")

	db := openAt(t, path, script(createItems))
	insertItem(t, db, "a", 1)
	require.NoError(t, db.Close())

	db = openAt(t, path, script(createItems, "ALTER TABLE items ADD COLUMN note TEXT;", "UPDATE items SET note = 'migrated';"))
	var note string
	require.NoError(t, db.Queryer(t.Context()).QueryRowContext(t.Context(), "SELECT note FROM items").Scan(&note))
	assert.Equal(t, "migrated", note)
	require.NoError(t, db.Close())
}

func TestOpen_FailedMigrationLeavesNoTrace(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")

	_, err := sqlitedb.Open(t.Context(), path, script(createItems+"INSERT INTO missing VALUES (1);"))
	require.ErrorContains(t, err, "000001_first.sql")

	db := openAt(t, path, script(createItems))
	assert.Zero(t, countItems(t, db))
	require.NoError(t, db.Close())
}

func TestOpen_RefusesNewerSchema(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")

	require.NoError(t, openAt(t, path, script(createItems, "CREATE TABLE later (id INTEGER);")).Close())

	_, err := sqlitedb.Open(t.Context(), path, script(createItems))
	require.ErrorContains(t, err, "newer version of natscope")
}

func TestOpen_RefusesSecondInstance(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")
	first := openAt(t, path, script(createItems))

	_, err := sqlitedb.Open(t.Context(), path, script(createItems))
	require.ErrorContains(t, err, "locked by another running natscope instance")

	require.NoError(t, first.Close())
	require.NoError(t, openAt(t, path, script(createItems)).Close())
}

func TestOpen_ReportsDamagedFile(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")
	require.NoError(t, os.WriteFile(path, []byte(strings.Repeat("not a database ", 100)), 0o600))

	_, err := sqlitedb.Open(t.Context(), path, script(createItems))
	require.ErrorContains(t, err, "is damaged")
	require.ErrorContains(t, err, path)
}

func TestOpen_FilesAreReadableByOwnerAlone(t *testing.T) {
	t.Parallel()
	if runtime.GOOS == "windows" {
		t.Skip("Windows has no permission bits")
	}
	dir := filepath.Join(t.TempDir(), "odd #name? 100% a+b&c=d")
	require.NoError(t, os.Mkdir(dir, 0o755))
	db := openAt(t, filepath.Join(dir, "test.db"), script(createItems))
	insertItem(t, db, "a", 1)

	files, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Len(t, files, 2, "the database and its write-ahead log")
	for _, file := range files {
		info, err := file.Info()
		require.NoError(t, err)
		assert.Equal(t, os.FileMode(0o600), info.Mode().Perm(), file.Name())
	}
	require.NoError(t, db.Close())
}

const createParentAndChild = `
CREATE TABLE parents (id INTEGER NOT NULL PRIMARY KEY, color TEXT NOT NULL CHECK (color IN ('red'))) STRICT;
CREATE TABLE children (parent_id INTEGER NOT NULL REFERENCES parents ON DELETE CASCADE) STRICT;
INSERT INTO parents VALUES (1, 'red');
INSERT INTO children VALUES (1);
`

func TestOpen_RebuildingATableKeepsItsChildren(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")
	require.NoError(t, openAt(t, path, script(createParentAndChild)).Close())

	db := openAt(t, path, script(createParentAndChild, `
CREATE TABLE new_parents (id INTEGER NOT NULL PRIMARY KEY, color TEXT NOT NULL CHECK (color IN ('red', 'blue'))) STRICT;
INSERT INTO new_parents SELECT * FROM parents;
DROP TABLE parents;
ALTER TABLE new_parents RENAME TO parents;
`))
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	count := func() (children int) {
		require.NoError(t, db.Queryer(t.Context()).QueryRowContext(t.Context(), "SELECT count(*) FROM children").Scan(&children))
		return children
	}
	assert.Equal(t, 1, count())

	_, err := db.Queryer(t.Context()).ExecContext(t.Context(), "DELETE FROM parents")
	require.NoError(t, err)
	assert.Zero(t, count(), "foreign keys work again after the migrations")
}

func TestOpen_RefusesMigrationThatLeavesOrphans(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "test.db")

	_, err := sqlitedb.Open(t.Context(), path, script(createParentAndChild, "DELETE FROM parents;"))
	require.ErrorContains(t, err, "000002_second.sql")
	require.ErrorContains(t, err, "rows refer to rows that do not exist")
}

func TestWrites_AreRefusedOnceTheFileIsGone(t *testing.T) {
	t.Parallel()
	if runtime.GOOS == "windows" {
		t.Skip("Windows does not let an open file be deleted")
	}

	for name, lose := range map[string]func(path string) error{
		"deleted": os.Remove,
		"replaced": func(path string) error {
			return errors.Join(os.Rename(path, path+".old"), os.WriteFile(path, nil, 0o600))
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			path := filepath.Join(t.TempDir(), "test.db")
			db := openAt(t, path, script(createItems))
			t.Cleanup(func() { require.NoError(t, db.Close()) })
			insertItem(t, db, "a", 1)
			require.NoError(t, lose(path))

			require.ErrorIs(t, insertIn(t.Context(), db, "b"), sqlitedb.ErrGone)
			require.ErrorIs(t, db.WithTransaction(t.Context(), func(ctx context.Context) error { return insertIn(ctx, db, "b") }), sqlitedb.ErrGone)
			assert.Equal(t, 1, countItems(t, db), "what is open can still be read")
		})
	}
}
