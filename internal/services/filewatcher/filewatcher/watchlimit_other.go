// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

//go:build !darwin

package filewatcher

import (
	"math"
	"os"
	"strconv"
	"strings"
)

// maxWatchesFile holds the number of watches Linux lets a user have.
const maxWatchesFile = "/proc/sys/fs/inotify/max_user_watches"

// systemBudget counts watches: a directory takes one, whatever it holds. There are any number of them where the system
// names no limit.
func systemBudget() watchBudget {
	budget := watchBudget{limit: math.MaxInt, directory: 1, things: "folders"}
	text, err := os.ReadFile(maxWatchesFile)
	if err != nil {
		return budget
	}
	if limit, err := strconv.Atoi(strings.TrimSpace(string(text))); err == nil {
		budget.limit = limit
	}
	return budget
}
