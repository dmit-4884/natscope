// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"log/slog"
	"sync"

	"github.com/altessa-s/go-atlas-core/runtime/panics"
	"github.com/altessa-s/go-atlas/cache/lru"

	"github.com/dmit-4884/natscope/internal/pkg/bsr"
	"github.com/dmit-4884/natscope/internal/pkg/keylock"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"
	"github.com/dmit-4884/natscope/internal/services/proto/registry"

	"golang.org/x/time/rate"

	slogx "github.com/altessa-s/go-slogx"
	fwsvc "github.com/dmit-4884/natscope/internal/services/filewatcher"
	gitfetchersvc "github.com/dmit-4884/natscope/internal/services/gitfetcher"
	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	conflictsstorage "github.com/dmit-4884/natscope/internal/storages/proto/conflicts"
	descriptorsstorage "github.com/dmit-4884/natscope/internal/storages/proto/descriptors"
	filesetsstorage "github.com/dmit-4884/natscope/internal/storages/proto/filesets"
	sourcesstorage "github.com/dmit-4884/natscope/internal/storages/proto/sources"
)

// ProtoReloadCallback runs synchronously inside notifyReload after a recompile
// — keep it cheap.
type ProtoReloadCallback func(messageCount int)

// Service implements proto.Service interface.
type Service struct {
	logger             *slog.Logger
	sourcesStorage     sourcesstorage.Storage
	fileSetsStorage    filesetsstorage.Storage
	descriptorsStorage descriptorsstorage.Storage
	conflictsStorage   conflictsstorage.Storage
	gitFetcher         gitfetchersvc.Service
	bsrRegistry        bsr.Registry
	mappingsService    mappingssvc.Service
	fileWatcher        fwsvc.Service
	registryCache      *registry.Cache
	learned            *lru.Cache[string, learnedType]
	detectBudget       *rate.Limiter

	// compileLocks lets one compile of a source run at a time, from reading the source to activating the schema.
	compileLocks keylock.Table
	// watchLocks keeps the watched directory of a source and the stored one in step.
	watchLocks keylock.Table

	reloadMu sync.RWMutex
	onReload ProtoReloadCallback
}

// New creates a new proto service.
func New(
	sourcesStorage sourcesstorage.Storage,
	fileSetsStorage filesetsstorage.Storage,
	descriptorsStorage descriptorsstorage.Storage,
	conflictsStorage conflictsstorage.Storage,
	gitFetcher gitfetchersvc.Service,
	bsrRegistry bsr.Registry,
	mappingsService mappingssvc.Service,
	fileWatcher fwsvc.Service,
) *Service {
	s := &Service{
		logger:             slog.Default().With(slogx.Module("service:proto")),
		sourcesStorage:     sourcesStorage,
		fileSetsStorage:    fileSetsStorage,
		descriptorsStorage: descriptorsStorage,
		conflictsStorage:   conflictsStorage,
		gitFetcher:         gitFetcher,
		bsrRegistry:        bsrRegistry,
		mappingsService:    mappingsService,
		fileWatcher:        fileWatcher,
		registryCache:      registry.NewCache(descriptorsStorage),
		learned:            panics.MustResult(lru.NewCache[string, learnedType](maxLearnedSubjects)),
		detectBudget:       rate.NewLimiter(detectScansPerSec, detectScansPerSec),
	}

	if fileWatcher != nil {
		fileWatcher.SetCallback(s.onFileWatcherChange)
	}

	return s
}

// SetOnReloadCallback registers a callback invoked after proto recompilation.
func (s *Service) SetOnReloadCallback(cb ProtoReloadCallback) {
	s.reloadMu.Lock()
	s.onReload = cb
	s.reloadMu.Unlock()
}

// notifyReload refreshes the conflict report and fires the reload callback with
// the current message count; called after every recompile/filewatcher reload.
// The schemas have changed by then, so it runs even when the caller has gone.
func (s *Service) notifyReload(ctx context.Context) {
	ctx = context.WithoutCancel(ctx)
	s.recomputeConflicts(ctx)
	s.learned.Purge()

	s.reloadMu.RLock()
	cb := s.onReload
	s.reloadMu.RUnlock()
	if cb == nil {
		return
	}
	cb(s.messageTypeCount(ctx))
}

// recomputeConflicts runs FindConflicts and overwrites conflicts storage;
// best-effort — errors are logged, not returned, so decode is never blocked.
func (s *Service) recomputeConflicts(ctx context.Context) {
	if s.conflictsStorage == nil {
		return
	}
	snaps := s.activeSnapshots(ctx)
	if len(snaps) < minActiveSnapshotsForConflictReport {
		// Single source can't conflict with itself at the cross-source level.
		//nolint:errcheck // best-effort cleanup of stale conflicts; persistence failure is non-fatal
		_ = s.conflictsStorage.ReplaceAll(ctx, nil)
		return
	}

	inputs := make([]protoutils.SchemaInput, 0, len(snaps))
	for _, snap := range snaps {
		if snap.Descriptor == nil || len(snap.Descriptor.DescriptorSet) == 0 {
			continue
		}
		inputs = append(inputs, protoutils.SchemaInput{
			SourceID: snap.SourceID,
			Revision: snap.Revision,
			Bytes:    snap.Descriptor.DescriptorSet,
		})
	}
	if err := s.conflictsStorage.ReplaceAll(ctx, protoutils.FindConflicts(inputs)); err != nil {
		s.logger.WarnContext(ctx, "recompute conflicts: persist failed", slogx.Error(err))
	}
}

// Compile-time checks that Service satisfies every segregated proto role.
var (
	_ protosvc.Registry      = (*Service)(nil)
	_ protosvc.Codec         = (*Service)(nil)
	_ protosvc.SourceManager = (*Service)(nil)
)
