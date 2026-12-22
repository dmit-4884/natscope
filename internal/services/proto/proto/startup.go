// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"log/slog"

	"github.com/altessa-s/go-atlas-core/runtime/panics"

	"github.com/dmit-4884/natscope/internal/entities"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	slogx "github.com/altessa-s/go-slogx"
)

// Start restores file watchers, then builds missing schemas, catches up with files edited while Natscope was not running
// and refreshes tracked branches in the background.
func (s *Service) Start(ctx context.Context) {
	sources, err := s.sourcesStorage.ListAll(ctx)
	if err != nil {
		s.logger.WarnContext(ctx, "startup: list sources failed", slogx.Error(err))
		return
	}
	for _, src := range sources {
		if watchable(src) {
			_, _ = s.followDirectory(ctx, src.Id) //nolint:errcheck // the compile that follows puts the error on the source
		}
	}

	bg := context.WithoutCancel(ctx)
	go func() {
		defer panics.Handle(bg)
		for _, src := range sources {
			if src.Enabled {
				s.warmUp(bg, src)
			}
		}
	}()
}

func (s *Service) warmUp(ctx context.Context, src *entities.ProtoSource) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, startupCompileTimeout)
	defer cancel()

	tracksRef := src.SourceType == entities.SourceTypeGit || src.SourceType == entities.SourceTypeBSR
	if tracksRef && src.SelectedRef != nil && src.SelectedRef.Kind.Movable() {
		s.logRefresh(ctx, src)
		return
	}
	if src.SourceType == entities.SourceTypeLocal && src.WatcherEnabled {
		s.catchUp(ctx, src.Id)
		return
	}
	revision, err := activeRevision(src)
	if err != nil {
		return
	}
	if ok, err := s.hasSchema(ctx, src.Id, revision); err != nil || ok {
		return
	}
	if tracksRef {
		if _, _, err := s.switchRef(ctx, src.Id, *src.SelectedRef, src); err != nil {
			s.logger.WarnContext(ctx, "startup: build source schema failed", slog.String("source_id", src.Id), slogx.Error(err))
		}
		return
	}
	s.logRefresh(ctx, src)
}

// catchUp compiles a watched local source whose files changed since its schema was built.
func (s *Service) catchUp(ctx context.Context, sourceID string) {
	if _, err := s.compileLocal(ctx, sourceID, true); err != nil {
		s.logger.WarnContext(ctx, "build watched source schema failed", slog.String("source_id", sourceID), slogx.Error(err))
	}
}

func (s *Service) catchUpInBackground(ctx context.Context, sourceID string) {
	bg := context.WithoutCancel(ctx)
	go func() {
		defer panics.Handle(bg)
		ctx, cancel := corecontext.ApplyTimeout(bg, startupCompileTimeout)
		defer cancel()
		s.catchUp(ctx, sourceID)
	}()
}

func (s *Service) logRefresh(ctx context.Context, src *entities.ProtoSource) {
	if _, _, err := s.RefreshSource(ctx, src.Id); err != nil {
		s.logger.WarnContext(ctx, "startup: refresh source failed", slog.String("source_id", src.Id), slogx.Error(err))
	}
}
