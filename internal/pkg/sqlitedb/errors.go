// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlitedb

import (
	"database/sql"
	"errors"

	"github.com/ncruces/go-sqlite3"
)

// What can happen to the database file under any statement.
var (
	// ErrFull means the disk has no space for a change.
	ErrFull error = sqlite3.FULL
	// ErrGone means the file was deleted or replaced while it is open.
	ErrGone = errors.New("the database file was deleted or replaced")
	// ErrDamaged means the file does not hold what SQLite wrote.
	ErrDamaged error = sqlite3.CORRUPT
	// ErrInterrupted means the request ended while its statement ran.
	ErrInterrupted error = sqlite3.INTERRUPT
)

// Errors names the domain errors one storage reports for what the database finds. A nil field leaves the database
// error as it is.
type Errors struct {
	// NotFound is a statement that matched no row.
	NotFound error
	// Duplicate is a row refused by a UNIQUE constraint.
	Duplicate error
	// MissingParent is a row that refers to a parent row the database does not have.
	MissingParent error
}

// Translate returns the domain error for err, or err itself when the storage names none.
func (e Errors) Translate(err error) error {
	switch {
	case e.NotFound != nil && errors.Is(err, sql.ErrNoRows):
		return e.NotFound
	case e.Duplicate != nil && errors.Is(err, sqlite3.CONSTRAINT_UNIQUE):
		return e.Duplicate
	case e.MissingParent != nil && errors.Is(err, sqlite3.CONSTRAINT_FOREIGNKEY):
		return e.MissingParent
	default:
		return err
	}
}

// RequireRow translates the result of a statement that has to change a row; changing none is NotFound.
func (e Errors) RequireRow(changed int64, err error) error {
	if err == nil && changed == 0 {
		return e.NotFound
	}
	return e.Translate(err)
}
