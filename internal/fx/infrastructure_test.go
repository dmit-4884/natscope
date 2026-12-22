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
	"go.uber.org/fx"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/appconfig"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/storages/connections"
)

// TestNewSecretsVault_KeyringUnavailableFailsClosed checks that an unavailable explicit keyring fails at startup.
func TestNewSecretsVault_KeyringUnavailableFailsClosed(t *testing.T) {
	probeErr := errors.New("dbus-launch: executable file not found in $PATH")
	keyring.MockInitWithError(probeErr)
	t.Cleanup(keyring.MockInit)

	cfg := &appconfig.Config{Secrets: &appconfig.SecretsConfig{Backend: appconfig.SecretsBackendKeyring}}

	_, err := newSecretsVault(cfg, nil)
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

	vault, err := newSecretsVault(cfg, nil)
	if err != nil {
		t.Fatalf("newSecretsVault() error = %v, want nil", err)
	}
	if vault == nil {
		t.Fatal("newSecretsVault() returned a nil vault with no error")
	}
}

// TestStart_PicksAVault starts the storages of a workspace the way the server does, with and without a keychain.
func TestStart_PicksAVault(t *testing.T) {
	locked := errors.New("keychain is locked")
	fileKey := strings.Repeat("ab", 32)
	start := func(t *testing.T, dir, fileKey string, save bool) (secrets.Vault, error) {
		t.Helper()
		var vault secrets.Vault
		var storage connections.Storage
		app := fx.New(
			fx.NopLogger,
			fx.Supply(&appconfig.Config{
				Secrets: &appconfig.SecretsConfig{FileKey: fileKey},
				Storage: &appconfig.StorageConfig{Local: &appconfig.LocalStorageConfig{DataDir: dir}},
			}),
			InfrastructureModule(),
			StoragesModule(),
			fx.Populate(&storage, &vault),
		)
		if app.Err() != nil {
			return nil, app.Err()
		}
		require.NoError(t, app.Start(t.Context()))
		defer func() { require.NoError(t, app.Stop(t.Context())) }()
		if save {
			require.NoError(t, storage.Save(t.Context(), entities.SavedConnectionNew(func(c *entities.SavedConnection) {
				c.Name, c.URLs = "prod", []string{"nats://h"}
				c.Auth = &entities.AuthConfig{Method: entities.AuthMethodToken, Token: new("t")}
			})))
		}
		return vault, nil
	}

	tests := []struct {
		name string
		// before prepares the directory with a keychain at hand.
		before   func(t *testing.T, dir string)
		fileKey  string
		keychain error
		want     secrets.Vault
		wantErr  string
	}{
		{name: "the first start uses the keychain", want: &secrets.Keyring{}},
		{name: "the first start without a keychain uses a file", keychain: locked, want: &secrets.File{}},
		{
			name: "a workspace without secrets may change over",
			before: func(t *testing.T, dir string) {
				t.Helper()
				_, err := start(t, dir, "", false)
				require.NoError(t, err)
			},
			keychain: locked, want: &secrets.File{},
		},
		{
			name:     "secrets in a keychain that is locked today are not left behind",
			before:   func(t *testing.T, dir string) { t.Helper(); _, err := start(t, dir, "", true); require.NoError(t, err) },
			keychain: locked, wantErr: "unlock it",
		},
		{
			name: "a file vault stays when a keychain appears",
			before: func(t *testing.T, dir string) {
				t.Helper()
				require.NoError(t, os.WriteFile(filepath.Join(dir, "vault.key"), []byte(fileKey), 0o600))
			},
			want: &secrets.File{},
		},
		{name: "a key from the environment means a file vault", keychain: locked, fileKey: fileKey, want: &secrets.File{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			keyring.MockInit()
			t.Cleanup(keyring.MockInit)
			dir := t.TempDir()
			if tt.before != nil {
				tt.before(t, dir)
			}
			if tt.keychain != nil {
				keyring.MockInitWithError(tt.keychain)
			}

			vault, err := start(t, dir, tt.fileKey, false)
			if tt.wantErr != "" {
				require.ErrorContains(t, err, tt.wantErr)
				return
			}
			require.NoError(t, err)
			assert.IsType(t, tt.want, vault)

			vault, err = start(t, dir, tt.fileKey, false)
			require.NoError(t, err, "the next start")
			assert.IsType(t, tt.want, vault)
		})
	}
}
