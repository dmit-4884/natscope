// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package sqlitedb opens the SQLite file behind every storage and holds what the storages share: transactions carried
// by the context, keyset pages, JSON columns and the translation of database errors into domain ones.
package sqlitedb
