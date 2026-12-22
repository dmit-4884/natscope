// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

//go:build !darwin

package filewatcher

import "math"

// watchLimit returns how many files and directories the watches may cover together: any number, because the system
// reports the changes of all of them through one descriptor.
func watchLimit() int { return math.MaxInt }
