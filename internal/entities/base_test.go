// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"testing"
	"time"
	"uuid"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNew(t *testing.T) {
	t.Parallel()

	e := New()

	_, err := uuid.Parse(e.Id)
	require.NoError(t, err)
	assert.Less(t, e.Id, New().Id)
	assert.WithinDuration(t, time.Now(), e.CreatedAt, time.Second)
	assert.Equal(t, e.CreatedAt, e.UpdatedAt)
	assert.Equal(t, e.CreatedAt.Truncate(time.Millisecond), e.CreatedAt, "a stored time reads back unchanged")
}

func TestBaseEntity_Touch(t *testing.T) {
	t.Parallel()

	old := time.UnixMilli(1).UTC()
	e := &BaseEntity{CreatedAt: old, UpdatedAt: old}

	e.Touch()

	assert.Equal(t, old, e.CreatedAt)
	assert.WithinDuration(t, time.Now(), e.UpdatedAt, time.Second)
	assert.Equal(t, e.UpdatedAt.Truncate(time.Millisecond), e.UpdatedAt)
}
