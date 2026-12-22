// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package secrets

import (
	"context"
	"maps"
	"sync"

	atlasmaps "github.com/altessa-s/go-atlas-core/collections/maps"
)

// Vault stores per-entity secret values outside the database. A namespace plus
// entity id addresses one set of named secrets (field name -> value).
type Vault interface {
	// Put replaces the stored secrets for (namespace, id). Empty values are
	// dropped; if nothing remains the entry is removed.
	Put(ctx context.Context, namespace, id string, secrets map[string]string) error
	// Get returns the stored secrets, or an empty map when none exist.
	Get(ctx context.Context, namespace, id string) (map[string]string, error)
	// Delete removes all secrets for (namespace, id); a missing entry is not an
	// error.
	Delete(ctx context.Context, namespace, id string) error
}

// Memory is an in-memory Vault for tests.
type Memory struct {
	mu   sync.Mutex
	data map[string]map[string]string
}

// NewMemory returns an empty in-memory vault.
func NewMemory() *Memory {
	return &Memory{data: map[string]map[string]string{}}
}

// Put stores a copy of the non-empty secrets, or clears the entry.
func (m *Memory) Put(_ context.Context, namespace, id string, secrets map[string]string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	clean := nonEmpty(secrets)
	if len(clean) == 0 {
		delete(m.data, account(namespace, id))
		return nil
	}
	m.data[account(namespace, id)] = clean
	return nil
}

// Get returns a copy of the entity's secrets, or an empty map.
func (m *Memory) Get(_ context.Context, namespace, id string) (map[string]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if v := m.data[account(namespace, id)]; v != nil {
		return maps.Clone(v), nil
	}
	return map[string]string{}, nil
}

// Delete drops the entity's secrets.
func (m *Memory) Delete(_ context.Context, namespace, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.data, account(namespace, id))
	return nil
}

// Sets returns what the vault holds, one map per entity, in no order.
func (m *Memory) Sets() []map[string]string {
	m.mu.Lock()
	defer m.mu.Unlock()
	sets := make([]map[string]string, 0, len(m.data))
	for _, set := range m.data {
		sets = append(sets, maps.Clone(set))
	}
	return sets
}

// Clear empties the vault.
func (m *Memory) Clear() {
	m.mu.Lock()
	defer m.mu.Unlock()
	clear(m.data)
}

// account is the keychain account (or memory key) for one entity's secrets.
func account(namespace, id string) string {
	return "secret/" + namespace + "/" + id
}

// nonEmpty returns a fresh map with the blank-valued entries removed.
func nonEmpty(in map[string]string) map[string]string {
	return atlasmaps.FilterMap(in, func(_, v string) bool { return v != "" })
}

var _ Vault = (*Memory)(nil)
