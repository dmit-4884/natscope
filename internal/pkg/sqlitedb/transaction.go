// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb

import (
	"context"
	"database/sql"
	"errors"
)

// Queryer runs statements, inside a transaction or on their own.
type Queryer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	PrepareContext(ctx context.Context, query string) (*sql.Stmt, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// txKey is the context key of the transaction open on db.
type txKey struct{ db *DB }

// transaction is an open transaction with what is to follow its end.
type transaction struct {
	*sql.Tx
	after []func(ctx context.Context, err error) error
}

// writer refuses to change a database whose file is gone.
type writer struct {
	*sql.DB
	db *DB
}

func (w writer) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	if err := w.db.checkFile(); err != nil {
		return nil, err
	}
	return w.DB.ExecContext(ctx, query, args...)
}

// Queryer returns the transaction WithTransaction put on ctx, or the database itself outside one.
func (db *DB) Queryer(ctx context.Context) Queryer {
	if tx, ok := ctx.Value(txKey{db}).(*transaction); ok {
		return tx.Tx
	}
	return writer{DB: db.pool, db: db}
}

// WithTransaction runs fn in a transaction and commits it when fn returns nil. Statements join it through the context
// fn receives; one run with another context waits for the only connection until that context ends. A nested call joins
// the outer transaction. Statements stop when ctx ends, but the commit goes through: fn may have changed the vault, and
// the database has to follow.
func (db *DB) WithTransaction(ctx context.Context, fn func(ctx context.Context) error) error {
	if _, nested := ctx.Value(txKey{db}).(*transaction); nested {
		return fn(ctx)
	}
	tx := &transaction{}
	err := db.transact(ctx, tx, fn)
	for _, after := range tx.after {
		err = errors.Join(err, after(context.WithoutCancel(ctx), err))
	}
	return err
}

// AfterTransaction has fn run once the outermost transaction on ctx has ended, with nil after its commit and with the
// reason after a rollback. It is for what a transaction cannot take back itself, such as a change of the vault.
func (db *DB) AfterTransaction(ctx context.Context, fn func(ctx context.Context, err error) error) {
	if tx, ok := ctx.Value(txKey{db}).(*transaction); ok {
		tx.after = append(tx.after, fn)
	}
}

func (db *DB) transact(ctx context.Context, open *transaction, fn func(ctx context.Context) error) error {
	if err := db.checkFile(); err != nil {
		return err
	}
	conn, err := db.pool.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	tx, err := conn.BeginTx(context.WithoutCancel(ctx), nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // a rollback after the commit reports sql.ErrTxDone
	open.Tx = tx
	if err := fn(context.WithValue(ctx, txKey{db}, open)); err != nil {
		return err
	}
	return tx.Commit()
}

// Transact is [DB.WithTransaction] for a function with a result.
func Transact[T any](ctx context.Context, db *DB, fn func(ctx context.Context) (T, error)) (T, error) {
	var result T
	err := db.WithTransaction(ctx, func(ctx context.Context) (err error) {
		result, err = fn(ctx)
		return err
	})
	if err != nil {
		var none T
		return none, err
	}
	return result, nil
}
