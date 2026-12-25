// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/encoding/hash"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"
	"github.com/dmit-4884/natscope/internal/services/proto/compiler"

	"google.golang.org/protobuf/reflect/protoreflect"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	slogx "github.com/altessa-s/go-slogx"
)

// maxStoredDiagnostics bounds the diagnostics kept with a source; responses carry all of them.
const maxStoredDiagnostics = 50

// build is what one compile of a source came to: the schema, or the problem that left it without one.
type build struct {
	schema  *entities.ProtoDescriptor
	problem string
	files   int
	diags   []entities.CompileDiagnostic
	roots   []string
	origin  string
}

func failedBuild(diags []entities.CompileDiagnostic, files int) *build {
	return &build{problem: compiler.Summarize(diags), files: files, diags: diags}
}

func (b *build) outcome() *entities.CompileOutcome {
	outcome := &entities.CompileOutcome{Valid: b.schema != nil, Diagnostics: b.diags}
	if b.schema != nil {
		outcome.MessageTypes, outcome.FileDescriptors = len(b.schema.MessageTypes), b.files
	}
	return outcome
}

func (b *build) result() *entities.ProtoCompileResult {
	result := &entities.ProtoCompileResult{
		At:          time.Now().UnixMilli(),
		Ok:          b.schema != nil,
		FileCount:   int32(b.files), //nolint:gosec // bounded by the size of a source
		Diagnostics: b.diags[:min(len(b.diags), maxStoredDiagnostics)],
		Roots:       b.roots,
		RootsOrigin: b.origin,
	}
	if b.schema != nil {
		result.MessageCount = int32(len(b.schema.MessageTypes)) //nolint:gosec // bounded by the size of a source
	} else if b.problem != "" {
		result.Error = &b.problem
	}
	return result
}

// buildFiles compiles fileSet with the settings of src; diags are what its reading found. diskRoot is the directory of a
// local source, digest the one of its files. An error means that the compile did not run to its end.
func (s *Service) buildFiles(
	ctx context.Context,
	src *entities.ProtoSource,
	fileSet *entities.ProtoFileSet,
	diags []entities.CompileDiagnostic,
	diskRoot, digest string,
) (*build, error) {
	b := &build{files: len(fileSet.Files), diags: diags}
	out, err := compiler.Compile(ctx, src, fileSet, diskRoot)
	if err != nil {
		b.problem = err.Error()
		return b, coreerrs.WrapOperation(err, "compile proto files")
	}
	b.diags = append(b.diags, out.Diags...)
	b.roots, b.origin = out.Roots, string(out.Origin)
	if out.HasErrors() {
		b.problem = compiler.Summarize(b.diags)
		return b, nil
	}
	set, err := out.DescriptorSet()
	if err != nil {
		b.problem = err.Error()
		return b, coreerrs.WrapOperation(err, "serialize descriptors")
	}
	b.files = len(out.FDS)
	b.schema = newSchema(src.Id, fileSet.Revision, set, out.MessageTypes(), slices.To(out.FDS, protoreflect.FileDescriptor.Path))
	b.schema.CompileSettings, b.schema.FilesDigest = compileSettings(src), digest
	return b, nil
}

// buildSet makes a schema of a compiled descriptor set, whose own files are those that are not imports.
func buildSet(sourceID, revision string, set []byte, parsed *protoschema.Schema, ownFiles []string) *build {
	return &build{
		schema: newSchema(sourceID, revision, set, parsed.MessagesIn(ownFiles), ownFiles),
		files:  parsed.Files.NumFiles(),
	}
}

func newSchema(sourceID, revision string, set []byte, messageTypes, ownFiles []string) *entities.ProtoDescriptor {
	return &entities.ProtoDescriptor{
		SourceID:      sourceID,
		Revision:      revision,
		DescriptorSet: set,
		Fingerprint:   hash.SHA256HexBytes(set),
		MessageTypes:  messageTypes,
		TargetFiles:   ownFiles,
		CompiledAt:    time.Now().UnixMilli(),
	}
}

// install makes the schema of b the active one of its source, together with the version of a Git or BSR source it belongs
// to. fileSet holds the files to keep for another compile, nil for none. A build without a schema only goes on record.
func (s *Service) install(
	ctx context.Context,
	sourceID string,
	b *build,
	fileSet *entities.ProtoFileSet,
	ref *entities.ProtoRef,
) error {
	if b.schema == nil {
		s.recordCompile(ctx, sourceID, b)
		return nil
	}
	if fileSet != nil {
		if err := s.fileSetsStorage.Save(ctx, fileSet); err != nil {
			return coreerrs.WrapOperation(err, "save proto files")
		}
	}
	if err := s.saveSchema(ctx, b.schema); err != nil {
		b.schema, b.problem = nil, err.Error()
		s.recordCompile(ctx, sourceID, b)
		return err
	}
	return s.activate(ctx, sourceID, b.schema, func(src *entities.ProtoSource) {
		src.LastCompile = b.result()
		if ref != nil {
			src.SelectedRef = ref
		}
	})
}

// activate makes a stored schema the one its source decodes with, even when the request that led to it has gone.
func (s *Service) activate(
	ctx context.Context,
	sourceID string,
	d *entities.ProtoDescriptor,
	mutate func(*entities.ProtoSource),
) error {
	ctx = context.WithoutCancel(ctx)
	_, err := s.sourcesStorage.Update(ctx, sourceID, func(src *entities.ProtoSource) {
		src.ActiveSchema = activeSchema(d)
		mutate(src)
	})
	if err != nil {
		return coreerrs.WrapOperation(err, "activate schema")
	}
	s.registryCache.InvalidateSource(sourceID)
	s.notifyReload(ctx)
	return nil
}

// recordCompile puts the result of b on the source without Touch, because a compile is not an edit. A source that misses
// it still decodes with the schema it has, so a failure goes to the log. A build the end of the service called off says
// nothing about the source.
func (s *Service) recordCompile(ctx context.Context, sourceID string, b *build) {
	if b.schema == nil && s.background.stopping() {
		return
	}
	defer s.activity.sourcesChanged()
	_, err := s.sourcesStorage.Update(context.WithoutCancel(ctx), sourceID, func(src *entities.ProtoSource) {
		src.LastCompile = b.result()
	})
	if err != nil && !errors.Is(err, errs.ErrProtoSourceNotFound) {
		s.logger.WarnContext(ctx, "compile result not saved", slog.String("source_id", sourceID), slogx.Error(err))
	}
}
