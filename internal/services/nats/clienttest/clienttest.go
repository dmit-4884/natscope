// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package clienttest stands in for the NATS service in the tests of those who get clients from it.
package clienttest

import (
	"context"

	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
)

// Always gives client for every connection.
func Always[Role any](client Role) natssvc.ClientAs[Role] {
	return func(context.Context, string) (Role, error) { return client, nil }
}
