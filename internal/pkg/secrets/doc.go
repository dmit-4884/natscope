// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package secrets stores per-entity secret values (NATS auth, TLS private keys, git tokens) outside the database,
// addressed by namespace and entity id. [Keyring] keeps them in the OS keychain, [File] in an encrypted file for hosts
// without one, [Memory] in memory for tests.
package secrets
