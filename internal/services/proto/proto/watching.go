// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"log/slog"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	slogx "github.com/altessa-s/go-slogx"
)

// watchable reports whether the directory of src is to be watched.
func watchable(src *entities.ProtoSource) bool {
	return src.SourceType == entities.SourceTypeLocal && src.Enabled && src.WatcherEnabled && src.LocalPath != nil
}

// followDirectory makes the file watcher do what the stored source asks for, and reports whether that is to watch its
// directory. Whoever changes the source calls it after the change, so the last call sees the last state.
func (s *Service) followDirectory(ctx context.Context, sourceID string) (watch bool, err error) {
	ctx = context.WithoutCancel(ctx)
	unlock, err := s.watchLocks.Lock(ctx, sourceID)
	if err != nil {
		return false, err
	}
	defer unlock()

	src, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil && !errors.Is(err, errs.ErrProtoSourceNotFound) {
		return false, err
	}
	if err != nil || !watchable(src) {
		s.fileWatcher.Unwatch(sourceID)
		return false, nil
	}
	return true, s.fileWatcher.Watch(sourceID, *src.LocalPath)
}

// watchAndBuild follows the directory of a changed source and builds the schema of the files already there, so the
// source decodes without waiting for a file change, a refresh or a restart. A directory that cannot be watched does not
// change what the source asks for: Activity tells the reason, and every build tries again.
func (s *Service) watchAndBuild(ctx context.Context, sourceID string) {
	watch, err := s.followDirectory(ctx, sourceID)
	if err != nil {
		s.logger.WarnContext(ctx, "source directory not watched", slog.String("source_id", sourceID), slogx.Error(err))
	}
	if watch {
		s.catchUpInBackground(sourceID)
	}
}
