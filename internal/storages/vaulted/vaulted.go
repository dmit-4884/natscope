// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package vaulted keeps the rows of a storage and their secrets in the vault together. The two have no common
// transaction, so a set of secrets never changes: a row names the key its set is under, and a change stores a new set
// under a new key. Whichever version of a row a reader or a crash is left with, its secrets are there.
package vaulted

import (
	"context"
	"crypto/rand"
	"errors"
	"log/slog"
	"maps"

	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"

	slogx "github.com/altessa-s/go-slogx"
)

// Set is the secrets of a row, by name, and the key they are under. A row without secrets has no key.
type Set struct {
	Key    *string
	Values map[string]string
}

// Lost reports a row whose secrets are not in the vault: it was deleted, or replaced by another.
func (s Set) Lost() bool {
	return s.Key != nil && len(s.Values) == 0
}

// Rows is a table whose rows have secrets in a namespace of the vault.
type Rows struct {
	DB        *sqlitedb.DB
	Vault     secrets.Vault
	Namespace string
}

// The namespaces of the tables whose rows have secrets.
const (
	Connections  = "connections"
	ProtoSources = "proto_sources"
)

// Lost names the rows of db whose secrets are not in vault.
func Lost(ctx context.Context, db *sqlitedb.DB, vault secrets.Vault) ([]string, error) {
	type keyed struct{ namespace, name, key string }
	rows, err := db.Queryer(ctx).QueryContext(ctx, `SELECT ?, name, secrets_key FROM connections WHERE secrets_key IS NOT NULL
		UNION ALL SELECT ?, name, secrets_key FROM proto_sources WHERE secrets_key IS NOT NULL`, Connections, ProtoSources)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []keyed
	for rows.Next() {
		var row keyed
		if err := rows.Scan(&row.namespace, &row.name, &row.key); err != nil {
			return nil, err
		}
		all = append(all, row)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var lost []string
	for _, row := range all {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		values, err := vault.Get(ctx, row.namespace, row.key)
		if err != nil {
			return nil, err
		}
		if len(values) == 0 {
			lost = append(lost, row.name)
		}
	}
	return lost, nil
}

// HasSecrets reports whether any row of db has secrets in a vault.
func HasSecrets(ctx context.Context, db *sqlitedb.DB) (found bool, err error) {
	err = db.Queryer(ctx).QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM connections WHERE secrets_key IS NOT NULL)
		OR EXISTS (SELECT 1 FROM proto_sources WHERE secrets_key IS NOT NULL)`).Scan(&found)
	return found, err
}

// Read returns a row and its secrets. An update may replace both after the row was read; reread then gets the row anew.
func Read[R any](
	ctx context.Context,
	rows Rows,
	row R,
	key func(row R) *string,
	reread func(ctx context.Context) (R, error),
) (R, Set, error) {
	for {
		set := Set{Key: key(row)}
		if set.Key == nil {
			return row, set, nil
		}
		var err error
		if set.Values, err = rows.Vault.Get(ctx, rows.Namespace, *set.Key); err != nil || len(set.Values) > 0 {
			return row, set, err
		}
		if row, err = reread(ctx); err != nil {
			return row, set, err
		}
		if again := key(row); again != nil && *again == *set.Key {
			return row, set, nil // the set is lost
		}
	}
}

// Change is one transaction on the rows, with what it does to the vault.
type Change struct {
	rows  Rows
	added []string
	// removed is what the vault loses before the commit, replaced after it.
	removed  []Set
	replaced []string
}

// Change runs write in a transaction, or in the one on ctx. When that fails, the vault is as it was: the sets write
// stored are gone, and those it removed are back.
func (r Rows) Change(ctx context.Context, write func(ctx context.Context, change *Change) error) error {
	return r.DB.WithTransaction(ctx, func(ctx context.Context) error {
		change := &Change{rows: r}
		r.DB.AfterTransaction(ctx, change.finish)
		return write(ctx, change)
	})
}

// finish follows the end of the transaction, which err says it was rolled back for.
func (c *Change) finish(ctx context.Context, err error) error {
	if err != nil {
		return c.undo(ctx)
	}
	for _, key := range c.replaced {
		if err := c.rows.Vault.Delete(ctx, c.rows.Namespace, key); err != nil {
			slog.Default().With(slogx.Module("storage:vaulted")).WarnContext(ctx, "replaced secrets stay in the vault",
				slog.String("namespace", c.rows.Namespace), slog.String("key", key), slogx.Error(err))
		}
	}
	return nil
}

// Put stores values in place of the set before and returns the key for the row, nil without secrets. A keychain is slow
// and may ask the user for permission, so it hears only about secrets that differ.
func (c *Change) Put(ctx context.Context, before Set, values map[string]string) (*string, error) {
	if maps.Equal(before.Values, values) {
		return before.Key, nil
	}
	c.Replace(before.Key)
	if len(values) == 0 {
		return nil, nil //nolint:nilnil // the row has no secrets
	}
	key := rand.Text()
	c.added = append(c.added, key)
	return &key, c.rows.Vault.Put(ctx, c.rows.Namespace, key, values)
}

// Replace drops the set under key once the change is committed. A vault that refuses then leaves a set nothing names.
func (c *Change) Replace(key *string) {
	if key != nil {
		c.replaced = append(c.replaced, *key)
	}
}

// Remove drops the set of a deleted row at once, so a vault that refuses keeps the row too. A crash before the commit
// leaves the row without its secrets, and it can be deleted again.
func (c *Change) Remove(ctx context.Context, set Set) error {
	if set.Key == nil {
		return nil
	}
	c.removed = append(c.removed, set)
	return c.rows.Vault.Delete(ctx, c.rows.Namespace, *set.Key)
}

func (c *Change) undo(ctx context.Context) error {
	var err error
	for _, key := range c.added {
		err = errors.Join(err, c.rows.Vault.Delete(ctx, c.rows.Namespace, key))
	}
	for _, set := range c.removed {
		err = errors.Join(err, c.rows.Vault.Put(ctx, c.rows.Namespace, *set.Key, set.Values))
	}
	return err
}
