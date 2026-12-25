// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package storagetest

import (
	"context"
	"errors"
	"maps"
	"sync"

	"github.com/dmit-4884/natscope/internal/pkg/secrets"

	atlasmaps "github.com/altessa-s/go-atlas-core/collections/maps"
)

// ErrVaultLocked is what a [LockedVault] answers to a change.
var ErrVaultLocked = errors.New("the vault is locked")

// LockedVault returns the secrets of the vault it wraps and refuses to change them, as a locked keychain does.
type LockedVault struct{ secrets.Vault }

func (LockedVault) Put(context.Context, string, string, map[string]string) error {
	return ErrVaultLocked
}

func (LockedVault) Delete(context.Context, string, string) error { return ErrVaultLocked }

// MemoryVault is an in-memory [secrets.Vault].
type MemoryVault struct {
	mu   sync.Mutex
	data map[string]map[string]string
}

// NewVault returns an empty in-memory vault.
func NewVault() *MemoryVault {
	return &MemoryVault{data: map[string]map[string]string{}}
}

// Put stores a copy of the non-empty secrets, or clears the entry.
func (m *MemoryVault) Put(_ context.Context, namespace, id string, set map[string]string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	clean := atlasmaps.FilterMap(set, func(_, v string) bool { return v != "" })
	if len(clean) == 0 {
		delete(m.data, namespace+"/"+id)
		return nil
	}
	m.data[namespace+"/"+id] = clean
	return nil
}

// Get returns a copy of the entity's secrets, or an empty map.
func (m *MemoryVault) Get(_ context.Context, namespace, id string) (map[string]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if v := m.data[namespace+"/"+id]; v != nil {
		return maps.Clone(v), nil
	}
	return map[string]string{}, nil
}

// Delete drops the entity's secrets.
func (m *MemoryVault) Delete(_ context.Context, namespace, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.data, namespace+"/"+id)
	return nil
}

// Sets returns what the vault holds, one map per entity, in no order.
func (m *MemoryVault) Sets() []map[string]string {
	m.mu.Lock()
	defer m.mu.Unlock()
	sets := make([]map[string]string, 0, len(m.data))
	for _, set := range m.data {
		sets = append(sets, maps.Clone(set))
	}
	return sets
}

// Clear empties the vault.
func (m *MemoryVault) Clear() {
	m.mu.Lock()
	defer m.mu.Unlock()
	clear(m.data)
}
