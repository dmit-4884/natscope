// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/ncruces/go-sqlite3"
	"github.com/ncruces/go-sqlite3/driver"
)

// fileMode keeps the database readable by its owner alone.
const fileMode = 0o600

// pragmas configure the connection. The exclusive locking mode holds the file until Close, which keeps a second
// Natscope process out; the busy timeout, in milliseconds, gives a process that is shutting down the time to let go.
// Full synchronization makes a committed transaction survive a power loss.
const pragmas = `
PRAGMA busy_timeout = 5000;
PRAGMA locking_mode = exclusive;
PRAGMA journal_mode = wal;
PRAGMA synchronous = full;
PRAGMA fullfsync = on;
PRAGMA foreign_keys = on;
`

// DB is an open database. It has one connection, so statements run one at a time.
type DB struct {
	pool *sql.DB
	path string
	file os.FileInfo
}

// Open opens the database at path, creates it when missing and applies the migrations it has not seen yet.
func Open(ctx context.Context, path string, migrations fs.FS) (*DB, error) {
	if err := createFile(path); err != nil {
		return nil, fmt.Errorf("create database file %s: %w", path, err)
	}
	pool, err := driver.Open(dataSource(path), func(conn *sqlite3.Conn) error { return conn.Exec(pragmas) })
	if err != nil {
		return nil, describeOpenError(path, err)
	}
	pool.SetMaxOpenConns(1)

	db := &DB{pool: pool, path: path}
	if err = db.migrate(ctx, migrations); err != nil {
		return nil, errors.Join(describeOpenError(path, err), db.Close()) //nolint:contextcheck // Close has a deadline of its own
	}
	if db.file, err = os.Stat(path); err != nil {
		return nil, errors.Join(fmt.Errorf("open database %s: %w", path, err), db.Close()) //nolint:contextcheck // as above
	}
	return db, nil
}

// checkFile reports whether the open file is still the one at the path. SQLite keeps writing to a file that was deleted
// or replaced, and everything it saved there is lost with the process.
func (db *DB) checkFile() error {
	if db.file == nil { // the migrations run before the file is known
		return nil
	}
	if now, err := os.Stat(db.path); err != nil || !os.SameFile(db.file, now) {
		return fmt.Errorf("%w: %s", ErrGone, db.path)
	}
	return nil
}

// closeTimeout is how long Close waits for the statement or transaction that runs.
const closeTimeout = 5 * time.Second

// Close waits for what runs, moves the write-ahead log into the database file and releases the lock on it. Statements that
// come later fail.
func (db *DB) Close() error {
	ctx, cancel := context.WithTimeout(context.Background(), closeTimeout)
	defer cancel()
	// SQLite merges the log when the last connection closes, and one in use closes only after the pool.
	conn, err := db.pool.Conn(ctx)
	if err != nil {
		return errors.Join(fmt.Errorf("close database %s while a transaction runs: %w", db.path, err), db.pool.Close())
	}
	return errors.Join(db.pool.Close(), conn.Close())
}

// createFile makes an empty database file with fileMode, which SQLite would create with the process umask instead.
func createFile(path string) error {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, fileMode)
	if err != nil {
		return err
	}
	return file.Close()
}

// dataSource addresses path as a URI whose modeof parameter gives the write-ahead log the mode of the database file.
func dataSource(path string) string {
	escaped := (&url.URL{Path: filepath.ToSlash(path)}).EscapedPath()
	// SQLite reads a plus sign in a query as itself, so a space needs the other escape.
	mode := strings.ReplaceAll(url.QueryEscape(path), "+", "%20")
	return "file:" + escaped + "?modeof=" + mode
}

// describeOpenError tells the user what to do about a database another process holds and about a damaged one.
func describeOpenError(path string, err error) error {
	switch {
	case errors.Is(err, sqlite3.BUSY):
		return fmt.Errorf("database file %s is locked by another running natscope instance; stop it and try again: %w", path, err)
	case errors.Is(err, sqlite3.NOTADB), errors.Is(err, sqlite3.CORRUPT):
		return fmt.Errorf("database file %s is damaged; move it aside to start with an empty workspace: %w", path, err)
	default:
		return fmt.Errorf("open database %s: %w", path, err)
	}
}
