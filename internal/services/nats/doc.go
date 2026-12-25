// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package nats gives the live clients of saved connections, by SavedConnection.Id and one role at a time ([ClientAs]), and
// tells how the connections fare. An operation of NATS is a method of a role in natsclient; nothing repeats it here.
package nats
