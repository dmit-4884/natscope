// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package secrets

import (
	"context"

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

// account is the keychain account for one entity's secrets.
func account(namespace, id string) string {
	return "secret/" + namespace + "/" + id
}

// nonEmpty returns a fresh map with the blank-valued entries removed.
func nonEmpty(in map[string]string) map[string]string {
	return atlasmaps.FilterMap(in, func(_, v string) bool { return v != "" })
}
