// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package filewatcher

import "context"

// ChangeCallback fires (debounced) on possible changes; it re-reads the
// directory itself, since passing contents would race slow compiles against
// fresh snapshots. ctx is the watcher-scoped context, canceled on Stop.
type ChangeCallback func(ctx context.Context, sourceID string)

// Service watches local directories for changes of .proto files and buf configs.
type Service interface {
	// Watch starts watching a directory for changes of .proto files and buf configs. An error leaves changes unnoticed;
	// Err returns it too. A directory that is not there yet is no error here, as it is watched once it appears.
	Watch(sourceID string, dirPath string) error

	// Err tells why changes in a source's directory go unnoticed, nil when they do not.
	Err(sourceID string) error

	// Unwatch stops watching a directory.
	Unwatch(sourceID string)

	// SetCallback sets the function to call when changes are detected.
	SetCallback(cb ChangeCallback)

	// Start begins the event loop.
	Start() error

	// Stop shuts down the watcher and all watches.
	Stop()
}
