// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package secrets_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/secrets"
)

func TestFileRoundTrip(t *testing.T) {
	dir := t.TempDir()
	v, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	ctx := t.Context()

	if err := v.Put(ctx, "connections", "c1", map[string]string{
		"auth.password": "pw", "auth.token": "tok",
	}); err != nil {
		t.Fatalf("put: %v", err)
	}
	got, err := v.Get(ctx, "connections", "c1")
	if err != nil {
		t.Fatalf("get: %v", err)
	}
	if got["auth.password"] != "pw" || got["auth.token"] != "tok" {
		t.Fatalf("round trip: %v", got)
	}
}

func TestFilePersistsAcrossReopen(t *testing.T) {
	dir := t.TempDir()
	ctx := t.Context()

	v1, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	if err := v1.Put(ctx, "sources", "s1", map[string]string{"auth.token": "ghp_x"}); err != nil {
		t.Fatalf("put: %v", err)
	}

	v2, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	got, err := v2.Get(ctx, "sources", "s1")
	if err != nil {
		t.Fatalf("get after reopen: %v", err)
	}
	if got["auth.token"] != "ghp_x" {
		t.Fatalf("want persisted secret, got %v", got)
	}
}

func TestFileVaultIsEncryptedOnDisk(t *testing.T) {
	dir := t.TempDir()
	ctx := t.Context()
	v, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	if err := v.Put(ctx, "connections", "c1", map[string]string{"auth.password": "hunter2"}); err != nil {
		t.Fatalf("put: %v", err)
	}
	raw, err := os.ReadFile(filepath.Join(dir, "secrets.vault"))
	if err != nil {
		t.Fatalf("read vault file: %v", err)
	}
	if strings.Contains(string(raw), "hunter2") {
		t.Fatal("secret stored in plaintext")
	}
}

func TestFilePutEmptyDeletes(t *testing.T) {
	dir := t.TempDir()
	ctx := t.Context()
	v, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	if err := v.Put(ctx, "connections", "c1", map[string]string{"auth.password": "pw"}); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if err := v.Put(ctx, "connections", "c1", map[string]string{"auth.password": ""}); err != nil {
		t.Fatalf("put empty: %v", err)
	}
	got, _ := v.Get(ctx, "connections", "c1")
	if len(got) != 0 {
		t.Fatalf("want cleared, got %v", got)
	}
}

func TestFileDeleteIdempotent(t *testing.T) {
	dir := t.TempDir()
	v, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	if err := v.Delete(t.Context(), "connections", "ghost"); err != nil {
		t.Fatalf("delete missing should be nil: %v", err)
	}
}

func TestFileUsesSuppliedKey(t *testing.T) {
	dir := t.TempDir()
	ctx := t.Context()
	key := strings.Repeat("cd", 32)

	v, err := secrets.NewFile(dir, key)
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	if err := v.Put(ctx, "connections", "c1", map[string]string{"auth.password": "pw"}); err != nil {
		t.Fatalf("put: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "vault.key")); !os.IsNotExist(err) {
		t.Fatalf("a supplied key must not be written beside the vault: %v", err)
	}

	reopened, err := secrets.NewFile(dir, key)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	if got, _ := reopened.Get(ctx, "connections", "c1"); got["auth.password"] != "pw" {
		t.Fatalf("want secret readable with the same key, got %v", got)
	}
	if _, err := secrets.NewFile(dir, strings.Repeat("ef", 32)); !errors.Is(err, secrets.ErrVaultKeyMismatch) {
		t.Fatalf("want ErrVaultKeyMismatch for another key, got %v", err)
	}
}

func TestFileRejectsMalformedSuppliedKey(t *testing.T) {
	if _, err := secrets.NewFile(t.TempDir(), "not-hex"); !errors.Is(err, secrets.ErrVaultKeyInvalid) {
		t.Fatalf("want ErrVaultKeyInvalid, got %v", err)
	}
}

func TestFileWrongKeyFailsClearly(t *testing.T) {
	dir := t.TempDir()
	ctx := t.Context()
	v, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("new: %v", err)
	}
	if err := v.Put(ctx, "connections", "c1", map[string]string{"auth.password": "pw"}); err != nil {
		t.Fatalf("put: %v", err)
	}

	// Replace the key: the vault must refuse to open with a clear error.
	keyPath := filepath.Join(dir, "vault.key")
	if err := os.WriteFile(keyPath, []byte(strings.Repeat("ab", 32)+"\n"), 0o600); err != nil {
		t.Fatalf("swap key: %v", err)
	}
	if _, err := secrets.NewFile(dir, ""); !errors.Is(err, secrets.ErrVaultKeyMismatch) {
		t.Fatalf("want ErrVaultKeyMismatch, got %v", err)
	}
}

// TestFilePersistLeavesNoTempFile pins that a completed write publishes exactly
// the vault file: a stray .tmp means the atomic replace did not run to the end.
func TestFilePersistLeavesNoTempFile(t *testing.T) {
	dir := t.TempDir()
	v, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("NewFile: %v", err)
	}
	if err := v.Put(t.Context(), "conn", "id-1", map[string]string{"password": "pw"}); err != nil {
		t.Fatalf("Put: %v", err)
	}

	if _, err := os.Stat(filepath.Join(dir, "secrets.vault.tmp")); !os.IsNotExist(err) {
		t.Fatalf("temp vault file must not survive a successful persist: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "secrets.vault")); err != nil {
		t.Fatalf("vault file must exist after persist: %v", err)
	}
}

// TestFilePersistSurvivesReopen proves the bytes actually reached the file, not
// just the in-memory map.
func TestFilePersistSurvivesReopen(t *testing.T) {
	dir := t.TempDir()
	v, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("NewFile: %v", err)
	}
	if err := v.Put(t.Context(), "conn", "id-1", map[string]string{"password": "pw"}); err != nil {
		t.Fatalf("Put: %v", err)
	}

	reopened, err := secrets.NewFile(dir, "")
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	got, err := reopened.Get(t.Context(), "conn", "id-1")
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if got["password"] != "pw" {
		t.Fatalf("secret did not survive reopen: %#v", got)
	}
}

// TestFileFailedWriteChangesNothing puts a directory where the vault writes its temporary file.
func TestFileFailedWriteChangesNothing(t *testing.T) {
	dir := t.TempDir()
	v, err := secrets.NewFile(dir, "")
	require.NoError(t, err)
	require.NoError(t, v.Put(t.Context(), "conn", "id-1", map[string]string{"password": "pw"}))
	require.NoError(t, os.MkdirAll(filepath.Join(dir, "secrets.vault.tmp", "occupied"), 0o700))

	require.Error(t, v.Put(t.Context(), "conn", "id-1", map[string]string{"password": "new"}))
	require.Error(t, v.Delete(t.Context(), "conn", "id-1"))

	got, err := v.Get(t.Context(), "conn", "id-1")
	require.NoError(t, err)
	require.Equal(t, map[string]string{"password": "pw"}, got)
}

// TestFileKeyIsWrittenWholeOrNotAtAll fails and interrupts the first start at the key: the next one has a vault that keeps
// its secrets.
func TestFileKeyIsWrittenWholeOrNotAtAll(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	key, half := filepath.Join(dir, "vault.key"), filepath.Join(dir, "vault.key.tmp")

	require.NoError(t, os.MkdirAll(filepath.Join(half, "in-the-way"), 0o700))
	_, err := secrets.NewFile(dir, "")
	require.Error(t, err)
	assert.NoFileExists(t, key, "a key that cannot be written completely is no key")
	require.NoError(t, os.RemoveAll(half))

	require.NoError(t, os.WriteFile(half, []byte("abcdef"), 0o600))
	vault, err := secrets.NewFile(dir, "")
	require.NoError(t, err)
	assert.NoFileExists(t, half)
	require.NoError(t, vault.Put(t.Context(), "connections", "1", map[string]string{"password": "p"}))

	reopened, err := secrets.NewFile(dir, "")
	require.NoError(t, err)
	kept, err := reopened.Get(t.Context(), "connections", "1")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"password": "p"}, kept)
}

// TestFileWithoutItsKeySaysWhatToBringBack loses the key of a vault: a new one opens nothing, and would only hide that the old
// one is gone.
func TestFileWithoutItsKeySaysWhatToBringBack(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	key, kept := filepath.Join(dir, "vault.key"), filepath.Join(t.TempDir(), "vault.key")
	vault, err := secrets.NewFile(dir, "")
	require.NoError(t, err)
	require.NoError(t, vault.Put(t.Context(), "connections", "1", map[string]string{"password": "p"}))
	require.NoError(t, os.Rename(key, kept))

	_, err = secrets.NewFile(dir, "")
	require.ErrorIs(t, err, secrets.ErrVaultKeyMissing)
	require.ErrorContains(t, err, key)
	require.ErrorContains(t, err, "SECRETS__FILE_KEY")
	assert.NoFileExists(t, key)

	hexKey, err := os.ReadFile(kept)
	require.NoError(t, err)
	_, err = secrets.NewFile(dir, string(hexKey))
	require.NoError(t, err, "the variable takes the text of the file")
	require.NoError(t, os.Rename(kept, key))
	reopened, err := secrets.NewFile(dir, "")
	require.NoError(t, err)
	got, err := reopened.Get(t.Context(), "connections", "1")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"password": "p"}, got)
}
