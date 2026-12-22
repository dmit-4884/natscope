// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"os"
	"strings"

	"github.com/altessa-s/go-atlas-core/collections/slices"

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
func (s *Service) compileLocal(ctx context.Context, source *entities.ProtoSource, onlyChanged bool) (*entities.CompileOutcome, error) {
	if source.LocalPath == nil || *source.LocalPath == "" {
		return nil, errs.InvalidRequest("the source has no local directory: enter one in its settings")
	}

	unlock := s.compileLocks.lock(source.Id)
	defer unlock()

	unwatched := s.unwatchedDiagnostics(source)
	walk, err := protoutils.WalkProtoTree(*source.LocalPath, protoutils.WalkOptions{
		ExcludePrefixes: source.ExcludePrefixes,
		CollectConfigs:  true,
	})
	if err != nil {
		s.recordCompile(ctx, source.Id, false, err.Error(), 0, 0, nil, nil, "", nil)
		return nil, errs.InvalidRequest("cannot read the directory of the source: %v", err)
	}

	digest := filesDigest(walk.Files, walk.Configs)
	if onlyChanged && len(unwatched) == 0 && source.LastCompile != nil && source.LastCompile.Ok && !warnsUnwatched(source.LastCompile) {
		stored, getErr := s.descriptorsStorage.Get(ctx, source.Id, LocalRevision)
		if getErr == nil && stored.FilesDigest == digest && stored.CompileSettings == compileSettings(source) {
			return &entities.CompileOutcome{Valid: true, MessageTypes: len(stored.MessageTypes)}, nil
		}
	}

	diags := unwatched
	diags = append(diags, skippedToDiagnostics(walk.Skipped)...)
	out, err := s.compile(ctx, source, walk.Files, walk.Configs, *source.LocalPath)
	if err != nil {
		s.recordCompile(ctx, source.Id, false, err.Error(), 0, len(walk.Files), diags, nil, "", nil)
		return nil, err
	}
	diags = append(diags, out.Diags...)

	if out.HasErrors() {
		s.recordCompile(ctx, source.Id, false, summarizeDiagnostics(diags),
			0, len(walk.Files), diags, out.Roots, string(out.Origin), nil)
		return &entities.CompileOutcome{Diagnostics: diags}, nil
	}

	d, err := s.storeSchema(ctx, source, LocalRevision, digest, out.FDS)
	if err != nil {
		s.recordCompile(ctx, source.Id, false, err.Error(), 0, len(out.FDS), diags, out.Roots, string(out.Origin), nil)
		return nil, err
	}
	s.recordCompile(ctx, source.Id, true, "", len(d.MessageTypes), len(out.FDS),
		diags, out.Roots, string(out.Origin), activeSchema(d))
	s.notifyReload(ctx)

	return &entities.CompileOutcome{
		Valid:           true,
		MessageTypes:    len(d.MessageTypes),
		FileDescriptors: len(out.FDS),
		Diagnostics:     diags,
	}, nil
}

// unwatchedMessage opens the warning of unwatchedDiagnostics.
const unwatchedMessage = "file changes go unnoticed: "

// unwatchedDiagnostics warns that a source with the watcher on misses the changes of its files. It tries the watch once
// more first, because the directory may have changed since the watch failed.
func (s *Service) unwatchedDiagnostics(source *entities.ProtoSource) []entities.CompileDiagnostic {
	if !source.WatcherEnabled || s.fileWatcher == nil {
		return nil
	}
	if s.fileWatcher.Err(source.Id) == nil || source.LocalPath == nil {
		return nil
	}
	err := s.fileWatcher.Watch(source.Id, *source.LocalPath)
	if err == nil {
		return nil
	}
	return []entities.CompileDiagnostic{{Severity: entities.DiagnosticWarning, Message: unwatchedMessage + err.Error()}}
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
