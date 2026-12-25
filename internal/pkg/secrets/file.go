// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package secrets

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"sync"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

const (
	fileVaultName = "secrets.vault"
	fileKeyName   = "vault.key"

	// fileMagic versions the on-disk layout: magic || 12-byte nonce || ciphertext.
	fileMagic = "NGV1"

	filePerm = 0o600
	dirPerm  = 0o700

	keyLen = 32 // AES-256

	// fileKeySetting names where an out-of-band key comes from, for error messages.
	fileKeySetting = "SECRETS__FILE_KEY"
)

// ErrVaultKeyMismatch is returned when the key cannot decrypt the vault file.
var ErrVaultKeyMismatch = errors.New("vault key does not match the vault file")

// ErrVaultCorrupt is returned when the vault file is truncated or not a natscope
// vault (missing magic).
var ErrVaultCorrupt = errors.New("vault file is corrupt or not a natscope vault")

// ErrVaultKeyMissing is returned when a vault file has lost the key beside it.
var ErrVaultKeyMissing = errors.New("the key of the secrets vault is missing")

// ErrVaultKeyInvalid is returned when the AES key material (env or key file) is
// not the expected hex-encoded 32 bytes.
var ErrVaultKeyInvalid = errors.New("vault key material is malformed")

// File is a Vault persisted as one AES-256-GCM-encrypted JSON file. It backs
// installs without a usable OS keychain (headless Linux, containers). The key
// file beside it is the trust anchor — both live under the data dir with
// user-only permissions.
type File struct {
	mu   sync.Mutex
	path string
	aead cipher.AEAD
	data map[string]map[string]string
}

// HasFile reports whether dir keeps its secrets in a [File] vault.
func HasFile(dir string) bool {
	for _, name := range []string{fileVaultName, fileKeyName} {
		if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
			return true
		}
	}
	return false
}

// NewFile opens (or initializes) the encrypted vault under dir. hexKey is an
// out-of-band hex AES-256 key; empty uses the key file beside the vault,
// generated along with a new vault. A missing vault file yields an empty vault.
func NewFile(dir, hexKey string) (*File, error) {
	if err := os.MkdirAll(dir, dirPerm); err != nil {
		return nil, coreerrs.WrapOperation(err, "create vault directory")
	}
	key, err := loadOrCreateKey(dir, hexKey)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, coreerrs.WrapOperation(err, "init vault cipher")
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, coreerrs.WrapOperation(err, "init vault cipher")
	}

	f := &File{path: filepath.Join(dir, fileVaultName), aead: aead}
	if err := f.load(); err != nil {
		return nil, err
	}
	return f, nil
}

// Put stores the non-empty secrets and persists, or clears the entry when
// none remain.
func (f *File) Put(ctx context.Context, namespace, id string, secrets map[string]string) error {
	clean := nonEmpty(secrets)
	if len(clean) == 0 {
		return f.Delete(ctx, namespace, id)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	next := maps.Clone(f.data)
	next[account(namespace, id)] = clean
	return f.replace(next)
}

// Get returns a copy of the entity's secrets, or an empty map.
func (f *File) Get(_ context.Context, namespace, id string) (map[string]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if v := f.data[account(namespace, id)]; v != nil {
		return maps.Clone(v), nil
	}
	return map[string]string{}, nil
}

// Delete drops the entity's secrets and persists; a missing entry is ignored.
func (f *File) Delete(_ context.Context, namespace, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.data[account(namespace, id)]; !ok {
		return nil
	}
	next := maps.Clone(f.data)
	delete(next, account(namespace, id))
	return f.replace(next)
}

// load decrypts the vault file into memory; a missing file is an empty vault.
func (f *File) load() error {
	raw, err := os.ReadFile(f.path)
	if os.IsNotExist(err) {
		f.data = map[string]map[string]string{}
		return nil
	}
	if err != nil {
		return coreerrs.WrapOperation(err, "read vault file")
	}
	nonceLen := f.aead.NonceSize()
	if len(raw) < len(fileMagic)+nonceLen || string(raw[:len(fileMagic)]) != fileMagic {
		return fmt.Errorf("vault file %s: %w", f.path, ErrVaultCorrupt)
	}
	nonce := raw[len(fileMagic) : len(fileMagic)+nonceLen]
	plain, err := f.aead.Open(nil, nonce, raw[len(fileMagic)+nonceLen:], nil)
	if err != nil {
		return fmt.Errorf(
			"decrypt vault file %s: %w — restore the original key or delete both "+
				"files to start over (stored secrets will need re-entering)",
			f.path, ErrVaultKeyMismatch)
	}
	data := map[string]map[string]string{}
	if err := json.Unmarshal(plain, &data); err != nil {
		return coreerrs.WrapOperation(err, "unmarshal vault")
	}
	f.data = data
	return nil
}

// replace makes data the content of the vault once the file holds it. Callers hold f.mu.
func (f *File) replace(data map[string]map[string]string) error {
	if err := f.persist(data); err != nil {
		return err
	}
	f.data = data
	return nil
}

// persist encrypts data and atomically replaces the vault file.
func (f *File) persist(data map[string]map[string]string) error {
	plain, err := json.Marshal(data)
	if err != nil {
		return coreerrs.WrapOperation(err, "marshal vault")
	}
	nonce := make([]byte, f.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return coreerrs.WrapOperation(err, "generate vault nonce")
	}
	blob := append([]byte(fileMagic), nonce...)
	blob = f.aead.Seal(blob, nonce, plain, nil)

	return coreerrs.WrapOperation(replaceFile(f.path, blob), "write vault file")
}

// replaceFile gives path the content data as a whole or not at all, whenever the program or the power fails.
func replaceFile(path string, data []byte) error {
	tmp := path + ".tmp"
	err := writeFileSync(tmp, data, filePerm)
	if err == nil {
		err = os.Rename(tmp, path)
	}
	if err != nil {
		_ = os.Remove(tmp) //nolint:errcheck // best-effort cleanup
		return err
	}
	syncDir(filepath.Dir(path))
	return nil
}

// writeFileSync writes and fsyncs before closing, so the rename that follows
// cannot publish a file whose contents are still only in the page cache.
func writeFileSync(path string, data []byte, perm os.FileMode) error {
	fh, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, perm)
	if err != nil {
		return err
	}
	if _, err := fh.Write(data); err != nil {
		_ = fh.Close() //nolint:errcheck
		return err
	}
	if err := fh.Sync(); err != nil {
		_ = fh.Close() //nolint:errcheck
		return err
	}
	return fh.Close()
}

// syncDir fsyncs a directory so the rename entry is durable. Best-effort:
// unsupported on some platforms, and the file contents are already durable.
func syncDir(dir string) {
	fh, err := os.Open(dir)
	if err != nil {
		return
	}
	_ = fh.Sync()  //nolint:errcheck // best-effort
	_ = fh.Close() //nolint:errcheck // read-only handle
}

// loadOrCreateKey returns the AES key: an out-of-band hexKey wins; otherwise a
// key file in dir is read, or generated when there is no vault yet that needs another.
func loadOrCreateKey(dir, hexKey string) ([]byte, error) {
	path := filepath.Join(dir, fileKeyName)
	if hexKey = strings.TrimSpace(hexKey); hexKey != "" {
		key, decErr := hex.DecodeString(hexKey)
		if decErr != nil || len(key) != keyLen {
			return nil, fmt.Errorf("%s must be %d hex-encoded bytes: %w", fileKeySetting, keyLen, ErrVaultKeyInvalid)
		}
		return key, nil
	}
	// Co-located key is obfuscation only: whoever reads the vault file can read
	// the key beside it. Set fileKeySetting for real at-rest protection.
	raw, err := os.ReadFile(path)
	switch {
	case err == nil:
		key, decErr := hex.DecodeString(strings.TrimSpace(string(raw)))
		if decErr != nil || len(key) != keyLen {
			return nil, fmt.Errorf(
				"vault key file %s is malformed — expected %d hex-encoded bytes: %w", path, keyLen, ErrVaultKeyInvalid)
		}
		return key, nil
	case os.IsNotExist(err):
		vault := filepath.Join(dir, fileVaultName)
		if _, statErr := os.Lstat(vault); !os.IsNotExist(statErr) {
			return nil, fmt.Errorf("%w: %s opens only with its key. Put %s back, or set %s to the text of that file or to the key the vault was "+
				"made with. Without the key, move %s away and enter the secrets again", ErrVaultKeyMissing, vault, path, fileKeySetting, fileVaultName)
		}
		key := make([]byte, keyLen)
		if _, rErr := rand.Read(key); rErr != nil {
			return nil, coreerrs.WrapOperation(rErr, "generate vault key")
		}
		// Secrets are encrypted with the key from now on, and none of them opens without it.
		if wErr := replaceFile(path, []byte(hex.EncodeToString(key)+"\n")); wErr != nil {
			return nil, coreerrs.WrapOperation(wErr, "write vault key file")
		}
		return key, nil
	default:
		return nil, coreerrs.WrapOperation(err, "read vault key file")
	}
}

var _ Vault = (*File)(nil)
