// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"sync"
)

// keyedLocks holds one lock per key. A lock is a channel of one slot, so that waiting for it ends with a context.
// The locks of keys no longer in use stay in the table.
type keyedLocks struct {
	slots sync.Map
}

// lock takes the lock of key, or returns the error of ctx when that ends first.
func (l *keyedLocks) lock(ctx context.Context, key string) (unlock func(), err error) {
	value, _ := l.slots.LoadOrStore(key, make(chan struct{}, 1))
	slot := value.(chan struct{}) //nolint:errcheck // the table holds nothing else
	select {
	case slot <- struct{}{}:
		return func() { <-slot }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
