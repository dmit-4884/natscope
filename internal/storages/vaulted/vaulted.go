// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package vaulted keeps the rows of a storage and their secrets in the vault together. The two have no common
// transaction, so the order of the steps decides what a failure leaves behind.
package vaulted

import (
	"context"
	"errors"
	"log/slog"
	"maps"

	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"

	slogx "github.com/altessa-s/go-slogx"
)

// Entry is the secrets of one row, by name, before and after a change. A deleted row has none after it.
type Entry struct {
	ID     string
	Before map[string]string
	After  map[string]string
}

// Rows is a table whose rows have secrets in a namespace of the vault.
type Rows struct {
	DB        *sqlitedb.DB
	Vault     secrets.Vault
	Namespace string
}

// Change runs write in a transaction and stores the secrets of the entries it returns before the commit. When a step
// fails, the previous secrets come back along with the previous rows. A keychain is slow and may ask the user for
// permission, so it hears only about secrets that differ.
func (r Rows) Change(ctx context.Context, write func(ctx context.Context) ([]Entry, error)) error {
	var touched []Entry
	err := r.DB.WithTransaction(ctx, func(ctx context.Context) error {
		entries, err := write(ctx)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if maps.Equal(entry.Before, entry.After) {
				continue
			}
			touched = append(touched, entry)
			if err := r.Vault.Put(ctx, r.Namespace, entry.ID, entry.After); err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil {
		return nil
	}
	for _, entry := range touched {
		err = errors.Join(err, r.Vault.Put(context.WithoutCancel(ctx), r.Namespace, entry.ID, entry.Before))
	}
	return err
}

// Forget removes the secrets of rows whose deletion is committed. One that stays goes to the log: nothing reads it, and
// the deletion cannot be repeated.
func (r Rows) Forget(ctx context.Context, ids ...string) {
	for _, id := range ids {
		if err := r.Vault.Delete(ctx, r.Namespace, id); err != nil {
			slog.Default().With(slogx.Module("storage:vaulted")).WarnContext(ctx, "secrets of a deleted entity stay in the vault",
				slog.String("namespace", r.Namespace), slog.String("id", id), slogx.Error(err))
		}
	}
}
