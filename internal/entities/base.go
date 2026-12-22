// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"time"
	"uuid"
)

// BaseEntity is the identity and the timestamps of an entity that clients create.
type BaseEntity struct {
	Id        string
	CreatedAt time.Time
	UpdatedAt time.Time
}

// New returns a BaseEntity created now. Its Id sorts after the earlier ones, so entities of the same millisecond keep
// their order in listings.
func New() *BaseEntity {
	now := storedNow()
	return &BaseEntity{Id: uuid.NewV7().String(), CreatedAt: now, UpdatedAt: now}
}

// Touch moves UpdatedAt to the current time.
func (e *BaseEntity) Touch() {
	e.UpdatedAt = storedNow()
}

// storedNow is the current time in the millisecond precision the database keeps.
func storedNow() time.Time {
	return time.Now().UTC().Truncate(time.Millisecond)
}
