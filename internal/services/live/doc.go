// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package live is the surface of the live views: a session per open view that reads a stream or listens on core NATS
// subjects, filters, limits the rate, decodes, and tells of every message it could not pass on.
//
// BroadcastReload makes the sessions decode anew; fx wires it to the changes of the schemas and the mappings.
//
// Implementations must be safe for concurrent use across goroutines.
package live
