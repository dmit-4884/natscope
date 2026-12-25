// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// Direction is which way messages are read. Empty leaves it to the settings of the user and then to DirectionBackward.
type Direction string

const (
	DirectionForward  Direction = "forward"
	DirectionBackward Direction = "backward"
)
