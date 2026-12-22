// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package keylock holds one lock per key.
package keylock

import (
	"context"
	"sync"
)

// Table is a set of locks, one per key. The zero value is ready for use. A key that nobody holds or waits for takes no
// space in it.
type Table struct {
	mu    sync.Mutex
	locks map[string]*lock
}

type lock struct {
	// slot is full while the lock is held; waiting for a channel can end with a context.
	slot chan struct{}
	// users counts the holder and those who wait.
	users int
}

// Lock takes the lock of key, or returns the error of ctx when that ends first.
func (t *Table) Lock(ctx context.Context, key string) (unlock func(), err error) {
	l := t.enter(key)
	select {
	case l.slot <- struct{}{}:
		return func() {
			<-l.slot
			t.leave(key, l)
		}, nil
	case <-ctx.Done():
		t.leave(key, l)
		return nil, ctx.Err()
	}
}

func (t *Table) enter(key string) *lock {
	t.mu.Lock()
	defer t.mu.Unlock()
	l, ok := t.locks[key]
	if !ok {
		if t.locks == nil {
			t.locks = make(map[string]*lock)
		}
		l = &lock{slot: make(chan struct{}, 1)}
		t.locks[key] = l
	}
	l.users++
	return l
}

func (t *Table) leave(key string, l *lock) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if l.users--; l.users == 0 {
		delete(t.locks, key)
	}
}
