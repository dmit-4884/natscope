// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
)

var (
	errNewerSchema = errors.New("a newer version of natscope created the database")
	errDangling    = errors.New("rows refer to rows that do not exist")
)

// migrate applies the .sql files of migrations in name order, each in its own transaction. The user_version pragma
// counts the files the database has already seen. Foreign keys are off meanwhile: rebuilding a table drops the old one,
// and that would delete the rows that refer to it.
func (db *DB) migrate(ctx context.Context, migrations fs.FS) error {
	names, err := fs.Glob(migrations, "*.sql")
	if err != nil {
		return err
	}
	var applied int
	if err = db.pool.QueryRowContext(ctx, "PRAGMA user_version").Scan(&applied); err != nil {
		return err
	}
	if applied > len(names) {
		return errNewerSchema
	}
	if _, err = db.pool.ExecContext(ctx, "PRAGMA foreign_keys = off"); err != nil {
		return err
	}
	for i, name := range names[applied:] {
		if err = db.apply(ctx, migrations, name, applied+i+1); err != nil {
			return fmt.Errorf("apply migration %s: %w", name, err)
		}
	}
	_, err = db.pool.ExecContext(ctx, "PRAGMA foreign_keys = on")
	return err
}

func (db *DB) apply(ctx context.Context, migrations fs.FS, name string, version int) error {
	script, err := fs.ReadFile(migrations, name)
	if err != nil {
		return err
	}
	return db.WithTransaction(ctx, func(ctx context.Context) error {
		queryer := db.Queryer(ctx)
		if _, err := queryer.ExecContext(ctx, string(script)); err != nil {
			return err
		}
		var dangling int
		if err := queryer.QueryRowContext(ctx, "SELECT count(*) FROM pragma_foreign_key_check").Scan(&dangling); err != nil {
			return err
		}
		if dangling > 0 {
			return fmt.Errorf("%d %w", dangling, errDangling)
		}
		_, err := queryer.ExecContext(ctx, fmt.Sprintf("PRAGMA user_version = %d", version))
		return err
	})
}
