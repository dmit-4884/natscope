// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package fx

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/zalando/go-keyring"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
)

// TestNewSecretsVault_KeyringUnavailableFailsClosed checks that an unavailable explicit keyring fails at startup.
func TestNewSecretsVault_KeyringUnavailableFailsClosed(t *testing.T) {
	probeErr := errors.New("dbus-launch: executable file not found in $PATH")
	keyring.MockInitWithError(probeErr)
	t.Cleanup(keyring.MockInit)

	cfg := &appconfig.Config{Secrets: &appconfig.SecretsConfig{Backend: appconfig.SecretsBackendKeyring}}

	_, err := newSecretsVault(cfg)
	if err == nil {
		t.Fatal("newSecretsVault() with an unavailable keychain, want an error")
	}
	if !errors.Is(err, probeErr) {
		t.Errorf("newSecretsVault() error = %v, want it to wrap %v", err, probeErr)
	}
}

// TestNewSecretsVault_KeyringAvailableSucceeds checks that a working explicit keyring is accepted.
func TestNewSecretsVault_KeyringAvailableSucceeds(t *testing.T) {
	keyring.MockInit()
	t.Cleanup(keyring.MockInit)

	cfg := &appconfig.Config{Secrets: &appconfig.SecretsConfig{Backend: appconfig.SecretsBackendKeyring}}

	vault, err := newSecretsVault(cfg)
	if err != nil {
		t.Fatalf("newSecretsVault() error = %v, want nil", err)
	}
	if vault == nil {
		t.Fatal("newSecretsVault() returned a nil vault with no error")
	}
}

// TestNewAutoVault_StaysWithItsVault checks that a data directory never changes vaults behind the user's back.
func TestNewAutoVault_StaysWithItsVault(t *testing.T) {
	locked := errors.New("keychain is locked")
	write := func(names ...string) func(t *testing.T, dir string) {
		return func(t *testing.T, dir string) {
			t.Helper()
			for _, name := range names {
				require.NoError(t, os.WriteFile(filepath.Join(dir, name), []byte(strings.Repeat("ab", 32)), 0o600))
			}
		}
	}

	tests := []struct {
		name     string
		prepare  func(t *testing.T, dir string)
		fileKey  string
		keychain error
		want     secrets.Vault
		wantErr  string
	}{
		{name: "a new directory uses the keychain", want: &secrets.Keyring{}},
		{name: "a new directory falls back to a file", keychain: locked, want: &secrets.File{}},
		{name: "a file vault stays when a keychain appears", prepare: write("vault.key"), want: &secrets.File{}},
		{name: "a keychain that is locked today is not replaced", prepare: write("natscope.db"), keychain: locked, wantErr: "unlock it"},
		{
			name: "a key from the environment means a file vault", prepare: write("natscope.db"), keychain: locked,
			fileKey: strings.Repeat("ab", 32), want: &secrets.File{},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			keyring.MockInit()
			if tt.keychain != nil {
				keyring.MockInitWithError(tt.keychain)
			}
			t.Cleanup(keyring.MockInit)
			dir := t.TempDir()
			if tt.prepare != nil {
				tt.prepare(t, dir)
			}

			vault, err := newSecretsVault(&appconfig.Config{
				Secrets: &appconfig.SecretsConfig{FileKey: tt.fileKey},
				Storage: &appconfig.StorageConfig{Local: &appconfig.LocalStorageConfig{DataDir: dir}},
			})

			if tt.wantErr != "" {
				require.ErrorIs(t, err, locked)
				require.ErrorContains(t, err, tt.wantErr)
				return
			}
			require.NoError(t, err)
			assert.IsType(t, tt.want, vault)
		})
	}
}
