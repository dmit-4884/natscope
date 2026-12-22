// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package migrations holds the database schema that every storage shares. sqlc reads the same files.
package migrations

import "embed"

// FS holds the migrations; they apply in file name order.
//
//go:embed *.sql
var FS embed.FS
