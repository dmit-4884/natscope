// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package vaulted_test

import (
	"context"
	"database/sql"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
	"github.com/dmit-4884/natscope/internal/storages/vaulted"

	connectionssqlite "github.com/dmit-4884/natscope/internal/storages/connections/sqlite"
	sourcessqlite "github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite"
)

const namespace = "things"

func secret(value string) map[string]string { return map[string]string{"secret": value} }

// failingVault stores a set and then fails when the set holds bad, as a keychain does that breaks off halfway.
type failingVault struct {
	*secrets.Memory
	bad   string
	calls int
}

func (v *failingVault) Put(ctx context.Context, namespace, id string, values map[string]string) error {
	v.calls++
	if err := v.Memory.Put(ctx, namespace, id, values); err != nil {
		return err
	}
	if values["secret"] == v.bad {
		return storagetest.ErrVaultLocked
	}
	return nil
}

func TestChange(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		// bad is the secret the vault fails to store.
		bad string
		// failCommit breaks the transaction at its end.
		failCommit bool
		want       []map[string]string
	}{
		{name: "leaves the new sets", want: []map[string]string{secret("same"), secret("new"), secret("added")}},
		{name: "a vault that fails halfway", bad: "added", want: []map[string]string{secret("same"), secret("old"), secret("gone")}},
		{name: "a commit that fails", failCommit: true, want: []map[string]string{secret("same"), secret("old"), secret("gone")}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			vault := &failingVault{Memory: secrets.NewMemory(), bad: tt.bad}
			rows := vaulted.Rows{DB: storagetest.Open(t), Vault: vault, Namespace: namespace}
			stored := map[string]vaulted.Set{}
			for _, value := range []string{"same", "old", "gone"} {
				require.NoError(t, vault.Memory.Put(t.Context(), namespace, value, secret(value)))
				stored[value] = vaulted.Set{Key: &value, Values: secret(value)}
			}

			keys := map[string]*string{}
			err := rows.Change(t.Context(), func(ctx context.Context, change *vaulted.Change) (err error) {
				if tt.failCommit {
					// Deferred, the missing source fails the commit instead of the insert.
					_, err := rows.DB.Queryer(ctx).ExecContext(ctx, "PRAGMA defer_foreign_keys = ON")
					require.NoError(t, err)
					_, err = rows.DB.Queryer(ctx).ExecContext(ctx, "INSERT INTO proto_file_sets VALUES ('missing', 'r', 0)")
					require.NoError(t, err)
				}
				if err := change.Remove(ctx, stored["gone"]); err != nil {
					return err
				}
				if keys["same"], err = change.Put(ctx, stored["same"], secret("same")); err != nil {
					return err
				}
				if keys["old"], err = change.Put(ctx, stored["old"], secret("new")); err != nil {
					return err
				}
				keys["added"], err = change.Put(ctx, vaulted.Set{}, secret("added"))
				return err
			})

			assert.ElementsMatch(t, tt.want, vault.Sets())
			if tt.bad != "" || tt.failCommit {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, 2, vault.calls, "unchanged secrets stay out of the keychain")
			assert.Equal(t, stored["same"].Key, keys["same"])
			assert.NotEqual(t, stored["old"].Key, keys["old"])
		})
	}
}

func TestChange_ARowThatLosesItsSecretsLosesItsKey(t *testing.T) {
	t.Parallel()
	vault := secrets.NewMemory()
	rows := vaulted.Rows{DB: storagetest.Open(t), Vault: vault, Namespace: namespace}
	require.NoError(t, vault.Put(t.Context(), namespace, "k", secret("old")))

	require.NoError(t, rows.Change(t.Context(), func(ctx context.Context, change *vaulted.Change) error {
		key, err := change.Put(ctx, vaulted.Set{Key: new("k"), Values: secret("old")}, map[string]string{})
		assert.Nil(t, key)
		return err
	}))

	assert.Empty(t, vault.Sets())
}

// TestRead covers a row whose secrets are gone by the time they are read.
func TestRead(t *testing.T) {
	t.Parallel()
	itself := func(key *string) *string { return key }
	vault := secrets.NewMemory()
	require.NoError(t, vault.Put(t.Context(), namespace, "new", secret("new")))
	rows := vaulted.Rows{Vault: vault, Namespace: namespace}

	tests := map[string]struct {
		row, again *string
		err        error
		want       vaulted.Set
	}{
		"no secrets":               {want: vaulted.Set{}},
		"present":                  {row: new("new"), want: vaulted.Set{Key: new("new"), Values: secret("new")}},
		"replaced meanwhile":       {row: new("old"), again: new("new"), want: vaulted.Set{Key: new("new"), Values: secret("new")}},
		"lost from the vault":      {row: new("old"), again: new("old"), want: vaulted.Set{Key: new("old"), Values: map[string]string{}}},
		"the row is gone as well":  {row: new("old"), err: sql.ErrNoRows},
		"secrets removed from row": {row: new("old"), want: vaulted.Set{}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			_, set, err := vaulted.Read(t.Context(), rows, tt.row, itself, func(context.Context) (*string, error) { return tt.again, tt.err })
			require.ErrorIs(t, err, tt.err)
			if tt.err == nil {
				assert.Equal(t, tt.want, set)
			}
		})
	}
}

func TestLost_NamesTheRowsWithoutTheirSecrets(t *testing.T) {
	t.Parallel()
	db, vault := storagetest.Open(t), secrets.NewMemory()
	connections, protoSources := connectionssqlite.New(db, vault), sourcessqlite.New(db, vault)
	withToken := func(name string) *entities.SavedConnection {
		return entities.SavedConnectionNew(func(c *entities.SavedConnection) {
			c.Name, c.URLs = name, []string{"nats://h"}
			c.Auth = &entities.AuthConfig{Method: entities.AuthMethodToken, Token: new("t")}
		})
	}
	require.NoError(t, connections.Save(t.Context(), withToken("prod"), entities.SavedConnectionNew(func(c *entities.SavedConnection) {
		c.Name, c.URLs = "open", []string{"nats://h"}
	})))
	source := entities.ProtoSourceNew()
	source.Name, source.SourceType, source.Token = "schemas", entities.SourceTypeGit, new("t")
	require.NoError(t, protoSources.Save(t.Context(), source))

	lost, err := vaulted.Lost(t.Context(), db, vault)
	require.NoError(t, err)
	assert.Empty(t, lost)

	vault.Clear()
	require.NoError(t, connections.Save(t.Context(), withToken("staging")))
	lost, err = vaulted.Lost(t.Context(), db, vault)
	require.NoError(t, err)
	assert.Equal(t, []string{"prod", "schemas"}, lost)
}
