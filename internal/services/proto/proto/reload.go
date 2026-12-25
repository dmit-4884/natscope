// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"log/slog"

	"github.com/altessa-s/go-atlas-core/runtime/panics"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	slogx "github.com/altessa-s/go-slogx"
)

// onFileWatcherChange is the debounced local-source change handler; the
// per-source lock stops overlapping bursts from persisting stale snapshots.
func (s *Service) onFileWatcherChange(ctx context.Context, sourceID string) {
	leave, ok := s.background.enter()
	if !ok {
		return
	}
	defer leave()
	ctx, cancel := corecontext.ApplyTimeout(ctx, fileWatcherDebounceTimeout)
	defer cancel()
	defer panics.Handle(ctx)

	source, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil {
		s.logger.ErrorContext(ctx, "filewatcher: failed to get source",
			slog.String("source_id", sourceID), slogx.Error(err))
		return
	}
	if !source.Enabled || !source.WatcherEnabled {
		return
	}
	if outcome, err := s.compileLocal(ctx, sourceID, false); err != nil {
		s.logger.ErrorContext(ctx, "filewatcher: recompile failed",
			slog.String("source_id", sourceID), slogx.Error(err))
	} else if !outcome.Valid {
		s.logger.WarnContext(ctx, "filewatcher: recompile produced diagnostics",
			slog.String("source_id", sourceID))
	}
}
