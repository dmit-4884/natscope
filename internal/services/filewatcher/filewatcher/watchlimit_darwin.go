// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package filewatcher

import "syscall"

// descriptorShare is the part of the process's file descriptors that watches may take: one in descriptorShare.
const descriptorShare = 2

// systemBudget counts file descriptors. On macOS a watch holds one for every file and directory in the watched one, and a
// process without free descriptors accepts no connections.
func systemBudget() watchBudget {
	budget := watchBudget{entry: 1, things: "files and folders"}
	var limit syscall.Rlimit
	if err := syscall.Getrlimit(syscall.RLIMIT_NOFILE, &limit); err == nil {
		budget.limit = int(limit.Cur / descriptorShare) //nolint:gosec // the kernel caps the limit far below MaxInt
	}
	return budget
}
