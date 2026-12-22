// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package vaulted_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
	"github.com/dmit-4884/natscope/internal/storages/vaulted"
)

const namespace = "things"

// breakingVault stores the secrets of the entity named broken and then fails, as a keychain does that cannot remove
// what the new secrets replace.
type breakingVault struct {
	secrets.Vault
	broken string
	puts   int
}

func (v *breakingVault) Put(ctx context.Context, namespace, id string, values map[string]string) error {
	v.puts++
	if err := v.Vault.Put(ctx, namespace, id, values); err != nil {
		return err
	}
	if id == v.broken {
		return storagetest.ErrVaultLocked
	}
	return nil
}

// secretsOf returns the secrets in the vault by entity.
func secretsOf(t *testing.T, vault secrets.Vault, ids ...string) map[string]string {
	t.Helper()
	out := map[string]string{}
	for _, id := range ids {
		stored, err := vault.Get(t.Context(), namespace, id)
		require.NoError(t, err)
		if secret, ok := stored["secret"]; ok {
			out[id] = secret
		}
	}
	return out
}

func entry(id, before, after string) vaulted.Entry {
	set := func(secret string) map[string]string {
		if secret == "" {
			return nil
		}
		return map[string]string{"secret": secret}
	}
	return vaulted.Entry{ID: id, Before: set(before), After: set(after)}
}

func TestChange(t *testing.T) {
	t.Parallel()
	changes := []vaulted.Entry{entry("kept", "same", "same"), entry("edited", "old", "new"), entry("removed", "old", ""), entry("added", "", "new")}
	before := map[string]string{"kept": "same", "edited": "old", "removed": "old"}

	tests := []struct {
		name string
		// broken is the entity whose secrets the vault fails to store.
		broken string
		// write runs in the transaction along with the changes.
		write func(t *testing.T, ctx context.Context, db *sqlitedb.DB)
		fails bool
		want  map[string]string
	}{
		{name: "stores what differs", want: map[string]string{"kept": "same", "edited": "new", "added": "new"}},
		{name: "a vault that fails halfway", broken: "removed", fails: true, want: before},
		{
			name: "a commit that fails",
			write: func(t *testing.T, ctx context.Context, db *sqlitedb.DB) {
				// Deferred, the missing source fails the commit instead of the insert.
				_, err := db.Queryer(ctx).ExecContext(ctx, "PRAGMA defer_foreign_keys = ON")
				require.NoError(t, err)
				_, err = db.Queryer(ctx).ExecContext(ctx, "INSERT INTO proto_file_sets VALUES ('missing', 'r', 0)")
				require.NoError(t, err)
			},
			fails: true,
			want:  before,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			vault := &breakingVault{Vault: secrets.NewMemory()}
			rows := vaulted.Rows{DB: storagetest.Open(t), Vault: vault, Namespace: namespace}
			for id, secret := range before {
				require.NoError(t, vault.Put(t.Context(), namespace, id, map[string]string{"secret": secret}))
			}
			vault.broken, vault.puts = tt.broken, 0

			err := rows.Change(t.Context(), func(ctx context.Context) ([]vaulted.Entry, error) {
				if tt.write != nil {
					tt.write(t, ctx, rows.DB)
				}
				return changes, nil
			})

			assert.Equal(t, tt.fails, err != nil, "%v", err)
			assert.Equal(t, tt.want, secretsOf(t, vault, "kept", "edited", "removed", "added"))
			if !tt.fails {
				assert.Equal(t, 3, vault.puts, "unchanged secrets stay out of the keychain")
			}
		})
	}
}

func TestForget(t *testing.T) {
	t.Parallel()
	vault := secrets.NewMemory()
	for _, id := range []string{"a", "b", "c"} {
		require.NoError(t, vault.Put(t.Context(), namespace, id, map[string]string{"secret": id}))
	}
	rows := vaulted.Rows{Vault: vault, Namespace: namespace}

	rows.Forget(t.Context(), "a", "b")

	assert.Equal(t, map[string]string{"c": "c"}, secretsOf(t, vault, "a", "b", "c"))
}
