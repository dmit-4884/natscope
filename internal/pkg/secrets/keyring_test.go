// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package secrets_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/zalando/go-keyring"

	"github.com/dmit-4884/natscope/internal/pkg/secrets"
)

const (
	service  = "natscope-test"
	mainItem = "secret/connections/a"
	// windowsLimit is the smallest item limit among the supported systems.
	windowsLimit = 2560
)

// parts returns the keychain items that hold the secrets of connection "a" besides its own.
func parts(t *testing.T) []string {
	t.Helper()
	text, err := keyring.Get(service, mainItem)
	if errors.Is(err, keyring.ErrNotFound) {
		return nil
	}
	require.NoError(t, err)
	require.LessOrEqual(t, len(text), windowsLimit)
	var item struct {
		Version string
		Parts   int
	}
	require.NoError(t, json.Unmarshal([]byte(text), &item))
	names := make([]string, item.Parts)
	for i := range names {
		names[i] = fmt.Sprintf("%s/%s/%d", mainItem, item.Version, i)
	}
	return names
}

func assertGone(t *testing.T, names []string) {
	t.Helper()
	for _, name := range names {
		_, err := keyring.Get(service, name)
		require.ErrorIs(t, err, keyring.ErrNotFound, name)
	}
}

func TestKeyring_SplitsSecretsTheSystemWouldRefuse(t *testing.T) {
	keyring.MockInit()
	vault, err := secrets.NewKeyring(service)
	require.NoError(t, err)
	// A 4096-bit RSA key takes 3.2 KB in PEM.
	large := map[string]string{"tls.clientKey": strings.Repeat("ключ\n", 700), "auth.credentials": strings.Repeat("c", 5000)}
	require.NoError(t, vault.Put(t.Context(), "connections", "a", large))

	first := parts(t)
	require.NotEmpty(t, first)
	for _, name := range first {
		text, err := keyring.Get(service, name)
		require.NoError(t, err)
		assert.LessOrEqual(t, len(text), windowsLimit)
	}
	reopened, err := secrets.NewKeyring(service)
	require.NoError(t, err)
	got, err := reopened.Get(t.Context(), "connections", "a")
	require.NoError(t, err)
	assert.Equal(t, large, got)

	large["auth.token"], large["auth.jwt"] = "t", strings.Repeat("j", 100_000)
	require.NoError(t, vault.Put(t.Context(), "connections", "a", large))
	second := parts(t)
	require.NotEmpty(t, second)
	assertGone(t, first)

	require.NoError(t, vault.Put(t.Context(), "connections", "a", map[string]string{"auth.token": "t"}))
	assert.Empty(t, parts(t))
	assertGone(t, second)

	require.NoError(t, vault.Put(t.Context(), "connections", "a", large))
	third := parts(t)
	require.NoError(t, vault.Delete(t.Context(), "connections", "a"))
	assertGone(t, append(third, mainItem))
}

func TestKeyring_ReadsEachEntryOnce(t *testing.T) {
	keyring.MockInit()
	vault, err := secrets.NewKeyring(service)
	require.NoError(t, err)
	require.NoError(t, vault.Put(t.Context(), "connections", "a", map[string]string{"password": "pw"}))

	keyring.MockInitWithError(errors.New("locked"))
	t.Cleanup(keyring.MockInit)

	got, err := vault.Get(t.Context(), "connections", "a")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"password": "pw"}, got)
	_, err = vault.Get(t.Context(), "connections", "b")
	require.ErrorIs(t, err, secrets.ErrUnavailable)
	require.ErrorIs(t, vault.Put(t.Context(), "connections", "a", map[string]string{"password": "new"}), secrets.ErrUnavailable)
	require.ErrorIs(t, vault.Delete(t.Context(), "connections", "a"), secrets.ErrUnavailable)
	got, err = vault.Get(t.Context(), "connections", "a")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"password": "pw"}, got, "a refused change changes nothing")
}

func TestNewKeyring_Unavailable(t *testing.T) {
	keyring.MockInitWithError(errors.New("no secret service"))
	t.Cleanup(keyring.MockInit)

	_, err := secrets.NewKeyring(service)
	require.ErrorIs(t, err, secrets.ErrUnavailable)
	require.ErrorContains(t, err, "no secret service")
}
