// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package filewatcher

import "syscall"

// descriptorShare is the part of the process's file descriptors that watches may take: one in descriptorShare.
const descriptorShare = 2

// watchLimit returns how many files and directories the watches may cover together. On macOS a watch holds a file
// descriptor for each of them, and a process without free descriptors accepts no connections.
func watchLimit() int {
	var limit syscall.Rlimit
	if err := syscall.Getrlimit(syscall.RLIMIT_NOFILE, &limit); err != nil {
		return 0
	}
	return int(limit.Cur / descriptorShare) //nolint:gosec // the kernel caps the limit far below MaxInt
}
