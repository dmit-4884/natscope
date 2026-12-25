// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package secrets_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/zalando/go-keyring"

	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
)

// TestVaults checks what every vault promises. It is not parallel: the keychain mock is global.
func TestVaults(t *testing.T) {
	keyring.MockInit()
	inKeychain, err := secrets.NewKeyring("natscope-test")
	require.NoError(t, err)
	inFile, err := secrets.NewFile(t.TempDir(), "")
	require.NoError(t, err)

	for name, vault := range map[string]secrets.Vault{"keyring": inKeychain, "file": inFile, "memory": storagetest.NewVault()} {
		t.Run(name, func(t *testing.T) {
			ctx := t.Context()
			get := func(id string) map[string]string {
				got, err := vault.Get(ctx, "connections", id)
				require.NoError(t, err)
				return got
			}
			assert.Equal(t, map[string]string{}, get("missing"))
			require.NoError(t, vault.Delete(ctx, "connections", "missing"))

			require.NoError(t, vault.Put(ctx, "connections", "a", map[string]string{"password": "pw", "token": "", "key": "k"}))
			require.NoError(t, vault.Put(ctx, "proto_sources", "a", map[string]string{"token": "t"}))
			assert.Equal(t, map[string]string{"password": "pw", "key": "k"}, get("a"), "empty values are dropped")
			get("a")["password"] = "changed by the caller"
			assert.Equal(t, "pw", get("a")["password"])

			require.NoError(t, vault.Put(ctx, "connections", "a", map[string]string{"password": "new"}))
			assert.Equal(t, map[string]string{"password": "new"}, get("a"), "a set replaces the previous one")

			require.NoError(t, vault.Put(ctx, "connections", "a", map[string]string{"password": ""}))
			assert.Empty(t, get("a"), "a set without values removes the entry")

			require.NoError(t, vault.Put(ctx, "connections", "a", map[string]string{"password": "pw"}))
			require.NoError(t, vault.Delete(ctx, "connections", "a"))
			assert.Empty(t, get("a"))
			other, err := vault.Get(ctx, "proto_sources", "a")
			require.NoError(t, err)
			assert.Equal(t, map[string]string{"token": "t"}, other, "another namespace is untouched")
		})
	}
}
