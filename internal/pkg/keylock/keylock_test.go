// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package keylock

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (t *Table) size() int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return len(t.locks)
}

func (t *Table) users(key string) int {
	t.mu.Lock()
	defer t.mu.Unlock()
	if l, ok := t.locks[key]; ok {
		return l.users
	}
	return 0
}

func TestTable_OneHolderPerKey(t *testing.T) {
	t.Parallel()
	var table Table
	var active, most atomic.Int32
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			unlock, err := table.Lock(t.Context(), "a")
			if !assert.NoError(t, err) {
				return
			}
			defer unlock()
			if now := active.Add(1); now > most.Load() {
				most.Store(now)
			}
			time.Sleep(time.Millisecond)
			active.Add(-1)
		})
	}
	wg.Wait()
	assert.EqualValues(t, 1, most.Load())
	assert.Zero(t, table.size(), "idle keys take no space")
}

func TestTable_KeysDoNotWaitForEachOther(t *testing.T) {
	t.Parallel()
	var table Table
	unlockA, err := table.Lock(t.Context(), "a")
	require.NoError(t, err)
	unlockB, err := table.Lock(t.Context(), "b")
	require.NoError(t, err)
	assert.Equal(t, 2, table.size())
	unlockA()
	unlockB()
	assert.Zero(t, table.size())
}

func TestTable_WaitEndsWithTheContext(t *testing.T) {
	t.Parallel()
	var table Table
	unlock, err := table.Lock(t.Context(), "a")
	require.NoError(t, err)

	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	_, err = table.Lock(ctx, "a")
	require.ErrorIs(t, err, context.DeadlineExceeded)
	assert.Equal(t, 1, table.users("a"), "the holder is still counted")

	unlock()
	assert.Zero(t, table.size())
}

func TestTable_AWaiterKeepsTheLockAlive(t *testing.T) {
	t.Parallel()
	var table Table
	unlock, err := table.Lock(t.Context(), "a")
	require.NoError(t, err)
	second := make(chan func(), 1)
	go func() {
		next, lockErr := table.Lock(t.Context(), "a")
		assert.NoError(t, lockErr)
		second <- next
	}()
	require.Eventually(t, func() bool { return table.users("a") == 2 }, time.Second, time.Millisecond)

	unlock()
	next := <-second
	assert.Equal(t, 1, table.users("a"))
	next()
	assert.Zero(t, table.size())
}
