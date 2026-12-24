// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"os"
	"strings"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/types/ptr"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"
)

// localPathInvalidMessage covers every ValidateLocalPath failure, so the RPC can't probe arbitrary paths.
const localPathInvalidMessage = "no .proto files found at this path"

// ValidateLocalPath probes a filesystem root, counting only includable
// .proto files (skips .git/node_modules); error means a genuine internal failure.
func (s *Service) ValidateLocalPath(_ context.Context, dirPath string) (*entities.LocalPathValidation, error) {
	invalid := func() (*entities.LocalPathValidation, error) {
		msg := localPathInvalidMessage
		return &entities.LocalPathValidation{Valid: false, Error: &msg}, nil
	}

	info, err := os.Stat(dirPath)
	if err != nil || !info.IsDir() {
		return invalid()
	}

	walk, err := protoutils.WalkProtoTree(dirPath, protoutils.WalkOptions{})
	if err != nil || len(walk.Files) == 0 {
		return invalid()
	}
	return &entities.LocalPathValidation{Valid: true, ProtoFileCount: len(walk.Files)}, nil
}

// compileLocal builds the schema of a local source from its files; with onlyChanged it keeps the schema of the last
// successful compile when the files and settings are still the same.
func (s *Service) compileLocal(ctx context.Context, sourceID string, onlyChanged bool) (*entities.CompileOutcome, error) {
	unlock, err := s.compileLocks.Lock(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	defer unlock()

	source, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	if ptr.Unwrap(source.LocalPath) == "" {
		return nil, errs.InvalidRequest("the source has no local directory: enter one in its settings")
	}

	unwatched := s.unwatchedDiagnostics(ctx, source)
	walk, err := protoutils.WalkProtoTree(*source.LocalPath, protoutils.WalkOptions{
		ExcludePrefixes: source.ExcludePrefixes,
		CollectConfigs:  true,
	})
	if err != nil {
		s.recordCompile(ctx, source.Id, &build{problem: err.Error()})
		return nil, errs.InvalidRequest("cannot read the directory of the source: %v", err)
	}

	digest := filesDigest(walk.Files, walk.Configs)
	if onlyChanged && len(unwatched) == 0 && source.LastCompile != nil && source.LastCompile.Ok && !warnsUnwatched(source.LastCompile) {
		stored, getErr := s.descriptorsStorage.Get(ctx, source.Id, LocalRevision)
		active := getErr == nil && source.ActiveSchema != nil && source.ActiveSchema.Fingerprint == stored.Fingerprint
		if active && stored.FilesDigest == digest && stored.CompileSettings == compileSettings(source) {
			return &entities.CompileOutcome{Valid: true, MessageTypes: len(stored.MessageTypes)}, nil
		}
	}

	fileSet := &entities.ProtoFileSet{Revision: LocalRevision, Files: walk.Files, Configs: walk.Configs, Excluded: walk.Excluded}
	b, err := s.buildFiles(ctx, source, fileSet, append(unwatched, skippedToDiagnostics(walk.Skipped)...), *source.LocalPath, digest)
	if err != nil {
		s.recordCompile(ctx, source.Id, b)
		return nil, err
	}
	return b.outcome(), s.install(ctx, source.Id, b, nil, nil)
}

// unwatchedMessage opens the warning of unwatchedDiagnostics.
const unwatchedMessage = "file changes go unnoticed: "

// unwatchedDiagnostics warns that a source with the watcher on misses the changes of its files. It tries the watch once
// more first, because the directory may have changed since the watch failed.
func (s *Service) unwatchedDiagnostics(ctx context.Context, source *entities.ProtoSource) []entities.CompileDiagnostic {
	if !source.WatcherEnabled || s.fileWatcher.Err(source.Id) == nil {
		return nil
	}
	if _, err := s.followDirectory(ctx, source.Id); err != nil {
		return []entities.CompileDiagnostic{{Severity: entities.DiagnosticWarning, Message: unwatchedMessage + err.Error()}}
	}
	return nil
}

func warnsUnwatched(last *entities.ProtoCompileResult) bool {
	for _, d := range last.Diagnostics {
		if strings.HasPrefix(d.Message, unwatchedMessage) {
			return true
		}
	}
	return false
}

// skippedToDiagnostics surfaces walk skips as INFO diagnostics so a missing
// file is never a mystery.
func skippedToDiagnostics(skipped []protoutils.SkippedFile) []entities.CompileDiagnostic {
	return slices.To(skipped, func(sk protoutils.SkippedFile) entities.CompileDiagnostic {
		return entities.CompileDiagnostic{
			Severity: entities.DiagnosticInfo,
			File:     sk.Path,
			Message:  "skipped during walk: " + sk.Reason,
		}
	})
}
