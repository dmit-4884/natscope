// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"

	"github.com/dmit-4884/natscope/internal/entities"
)

// Service runs live sessions: messages of a stream or of core NATS subjects, and changes of KeyValue buckets.
type Service interface {
	// Subscribe runs a session, calling emit per event, until ctx ends, emit fails or the source of the messages does. A
	// stream is read as fast as emit takes the messages, and nothing is taken from its consumers.
	Subscribe(ctx context.Context, in *entities.LiveSubscribeRequest, emit func(*entities.LiveEvent) error) error

	// BroadcastReload makes every running session decode what comes next anew, and tell its client why.
	BroadcastReload(cause entities.LiveReloadCause)

	// WatchKV sends the changes of a bucket in batches until ctx ends, emit fails or the connection drops the watch.
	// The first frame is empty and confirms the watch is running; a frame without changes also reports the
	// bucket's stream going offline and coming back.
	WatchKV(ctx context.Context, in *entities.KVWatchRequest, emit func(entities.KVWatchEvent) error) error
}
