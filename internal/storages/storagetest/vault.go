// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package storagetest

import (
	"context"
	"errors"

	"github.com/dmit-4884/natscope/internal/pkg/secrets"
)

// ErrVaultLocked is what a [LockedVault] answers to a change.
var ErrVaultLocked = errors.New("the vault is locked")

// LockedVault returns the secrets of the vault it wraps and refuses to change them, as a locked keychain does.
type LockedVault struct{ secrets.Vault }

func (LockedVault) Put(context.Context, string, string, map[string]string) error {
	return ErrVaultLocked
}

func (LockedVault) Delete(context.Context, string, string) error { return ErrVaultLocked }
