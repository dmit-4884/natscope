// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/types/ptr"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protosource"
)

// ValidateLocalPath looks for .proto files in a directory (skips .git/node_modules) and says what is wrong with it; the
// error is only for a caller that left.
func (s *Service) ValidateLocalPath(ctx context.Context, dirPath string) (*entities.LocalPathValidation, error) {
	ctx, cancel := context.WithTimeout(ctx, pathCheckTimeout)
	defer cancel()
	walk, err := walkDirectory(ctx, dirPath, protosource.WalkOptions{})
	switch {
	case errors.Is(err, context.Canceled):
		return nil, err
	case errors.Is(err, context.DeadlineExceeded):
		err = errs.InvalidRequest("%s is too large to look through in %d seconds: pick the directory that holds the .proto files",
			dirPath, int(pathCheckTimeout.Seconds()))
	case err == nil && len(walk.Files) == 0:
		err = errs.InvalidRequest("there are no .proto files in %s", dirPath)
	}
	if err != nil {
		return &entities.LocalPathValidation{Error: new(err.Error())}, nil
	}
	return &entities.LocalPathValidation{Valid: true, ProtoFileCount: len(walk.Files)}, nil
}

// checkAbsolute refuses a path that would depend on where natscope was started.
func checkAbsolute(dirPath string) error {
	if filepath.IsAbs(dirPath) {
		return nil
	}
	return errs.InvalidRequest("enter the full path of the directory: natscope does not know where %s begins", dirPath)
}

// walkDirectory reads the directory of a source and says in words why it cannot.
func walkDirectory(ctx context.Context, dirPath string, opts protosource.WalkOptions) (*protosource.WalkResult, error) {
	if err := checkAbsolute(dirPath); err != nil {
		return nil, err
	}
	info, err := os.Stat(dirPath)
	if err == nil && !info.IsDir() {
		return nil, errs.InvalidRequest("%s is a file: enter the directory that holds it", dirPath)
	}
	var walk *protosource.WalkResult
	if err == nil {
		walk, err = protosource.WalkProtoTree(ctx, dirPath, opts)
	}
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil, errs.InvalidRequest("there is no directory %s", dirPath)
	case errors.Is(err, fs.ErrPermission):
		return nil, errs.InvalidRequest("natscope may not read %s: give the user it runs as access", dirPath)
	case errors.Is(err, protosource.ErrWalkLimitExceeded):
		return nil, errs.InvalidRequest("%s holds more than natscope reads, %d .proto files or %d MB: pick a smaller directory",
			dirPath, protosource.DefaultMaxTotalFiles, protosource.DefaultMaxTotalBytes/bytesPerMB)
	}
	return walk, err
}

// compileLocal builds the schema of a local source from its files; with onlyChanged it keeps the schema of the last
// successful compile when the files and settings are still the same.
func (s *Service) compileLocal(ctx context.Context, sourceID string, onlyChanged bool) (*entities.CompileOutcome, error) {
	defer s.activity.build(sourceID)()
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

	if s.Activity(source).WatchProblem != "" {
		_, _ = s.followDirectory(ctx, sourceID) //nolint:errcheck // the directory may fit by now; the source shows it when not
	}
	walk, err := walkDirectory(ctx, *source.LocalPath, protosource.WalkOptions{
		ExcludePrefixes: source.ExcludePrefixes,
		CollectConfigs:  true,
	})
	if err != nil {
		s.recordCompile(ctx, source.Id, &build{problem: err.Error()})
		return nil, err
	}

	digest := filesDigest(walk.Files, walk.Configs)
	if onlyChanged && source.LastCompile != nil && source.LastCompile.Ok {
		stored, getErr := s.descriptorsStorage.Get(ctx, source.Id, LocalRevision)
		active := getErr == nil && source.ActiveSchema != nil && source.ActiveSchema.Fingerprint == stored.Fingerprint
		if active && stored.FilesDigest == digest && stored.CompileSettings == compileSettings(source) {
			return &entities.CompileOutcome{Valid: true, MessageTypes: len(stored.MessageTypes)}, nil
		}
	}

	fileSet := &entities.ProtoFileSet{Revision: LocalRevision, Files: walk.Files, Configs: walk.Configs, Excluded: walk.Excluded}
	b, err := s.buildFiles(ctx, source, fileSet, skippedToDiagnostics(walk.Skipped), *source.LocalPath, digest)
	if err != nil {
		s.recordCompile(ctx, source.Id, b)
		return nil, err
	}
	return b.outcome(), s.install(ctx, source.Id, b, nil, nil)
}

// skippedToDiagnostics surfaces walk skips as INFO diagnostics so a missing
// file is never a mystery.
func skippedToDiagnostics(skipped []protosource.SkippedFile) []entities.CompileDiagnostic {
	return slices.To(skipped, func(sk protosource.SkippedFile) entities.CompileDiagnostic {
		return entities.CompileDiagnostic{
			Severity: entities.DiagnosticInfo,
			File:     sk.Path,
			Message:  "skipped during walk: " + sk.Reason,
		}
	})
}
