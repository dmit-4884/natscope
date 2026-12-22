// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package connections is the saved-NATS-connections service surface: CRUD,
// duplication, and saved-config probing with probe-outcome persisted to Meta.
//
// Mutations must evict the live pool connection (next use re-dials), and
// saving a probe result must not touch UpdatedAt.
// Implementations must be safe for concurrent use.
package connections
