// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package compiler turns the .proto files of a source into descriptors, and what is wrong with them into diagnostics.
package compiler

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"

	"github.com/bufbuild/protocompile"
	"github.com/bufbuild/protocompile/linker"
	"github.com/bufbuild/protocompile/reporter"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"
	"github.com/dmit-4884/natscope/internal/pkg/protosource"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"

	atlasslices "github.com/altessa-s/go-atlas-core/collections/slices"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	coreio "github.com/altessa-s/go-atlas-core/io"
	slogx "github.com/altessa-s/go-slogx"
)

// Output is everything one compile pass produced.
type Output struct {
	FDS    []protoreflect.FileDescriptor
	Diags  []entities.CompileDiagnostic
	Roots  []string
	Origin protosource.RootsOrigin
}

// HasErrors reports whether any diagnostic is error-severity.
func (o *Output) HasErrors() bool {
	for _, d := range o.Diags {
		if d.Severity == entities.DiagnosticError {
			return true
		}
	}
	return false
}

// Compile resolves the import layout and runs protocompile; error
// diagnostics mean no descriptors, err is reserved for non-compile failures.
func Compile(
	ctx context.Context,
	src *entities.ProtoSource,
	fileSet *entities.ProtoFileSet,
	diskRoot string,
) (*Output, error) {
	excludes := protosource.NormalizeRoots(src.ExcludePrefixes)
	files, excludedCount := filterExcluded(fileSet.Files, excludes)

	layout := protosource.ResolveLayout(files, src.ImportRoots, fileSet.Configs)
	out := &Output{Diags: layout.Diags, Roots: layout.Roots, Origin: layout.Origin}
	if excludedCount > 0 {
		out.Diags = append(out.Diags, entities.CompileDiagnostic{
			Severity: entities.DiagnosticInfo,
			Message:  fmt.Sprintf("%d file(s) excluded by Exclude Prefixes %v", excludedCount, src.ExcludePrefixes),
		})
	}
	for _, p := range protosource.UnmatchedPaths(excludes, fileSet.Files) {
		if slices.ContainsFunc(fileSet.Excluded, func(dir string) bool { return protosource.UnderDir(p, dir) }) {
			continue
		}
		out.Diags = append(out.Diags, entities.CompileDiagnostic{
			Severity: entities.DiagnosticWarning,
			Message:  fmt.Sprintf("%q, one of the Exclude Prefixes, matches no .proto file of the source", p),
		})
	}
	if len(layout.Targets) == 0 && len(files)+excludedCount > 0 {
		out.Diags = append(out.Diags, entities.CompileDiagnostic{
			Severity: entities.DiagnosticError,
			Message:  "no compile targets after resolution",
			Hint:     "every file is excluded or outside the buf modules: check the Exclude Prefixes and the buf config of the source",
		})
	}
	if out.HasErrors() {
		return out, nil
	}

	var bufDeps []string
	for _, lock := range layout.Locks {
		bufDeps = append(bufDeps, protosource.ResolveBufDepsFromLock(lock)...)
	}
	if len(bufDeps) == 0 && diskRoot != "" {
		bufDeps = protosource.ResolveBufDeps(diskRoot)
	}

	resolvers := protocompile.CompositeResolver{
		&protocompile.SourceResolver{Accessor: protocompile.SourceAccessorFromMap(layout.Srcs)},
	}
	if len(bufDeps) > 0 {
		resolvers = append(resolvers, &protocompile.SourceResolver{ImportPaths: bufDeps, Accessor: confinedAccessor(bufDeps)})
	}
	resolver := protocompile.WithStandardImports(editionResolver{resolvers})

	rep := &collectingReporter{}
	compiler := protocompile.Compiler{
		Resolver:       resolver,
		SourceInfoMode: protocompile.SourceInfoStandard,
		Reporter:       rep,
	}

	slog.Default().With(slogx.Module("service:proto")).DebugContext(ctx, "resolved the layout of the proto files",
		slog.String("origin", string(layout.Origin)),
		slog.Any("roots", layout.Roots),
		slog.Int("targets", len(layout.Targets)),
		slog.Int("buf_dep_paths", len(bufDeps)))

	compiled, compileErr := compiler.Compile(ctx, layout.Targets...)

	for _, e := range rep.errs {
		out.Diags = append(out.Diags, enrichHint(errorWithPosToDiagnostic(e, entities.DiagnosticError), layout))
	}
	for _, w := range rep.warnings {
		out.Diags = append(out.Diags, errorWithPosToDiagnostic(w, entities.DiagnosticWarning))
	}
	if compileErr != nil && !errors.Is(compileErr, reporter.ErrInvalidSource) {
		switch ewp, ok := errors.AsType[reporter.ErrorWithPos](compileErr); {
		case ok:
			out.Diags = append(out.Diags, enrichHint(errorWithPosToDiagnostic(ewp, entities.DiagnosticError), layout))
		case len(out.Diags) == 0:
			return nil, compileErr
		default:
			out.Diags = append(out.Diags, entities.CompileDiagnostic{
				Severity: entities.DiagnosticError, Message: compileErr.Error(),
			})
		}
	}

	if out.HasErrors() {
		return out, nil
	}
	out.FDS = atlasslices.To(compiled, func(f linker.File) protoreflect.FileDescriptor { return f })
	return out, nil
}

// maxImportBytes bounds one file of the buf cache.
const maxImportBytes = 5 << 20

var errImportTooLarge = errors.New("imported file too large")

func confinedAccessor(roots []string) func(string) (io.ReadCloser, error) {
	return func(path string) (io.ReadCloser, error) {
		for _, root := range roots {
			rel, err := filepath.Rel(root, path)
			if err != nil || !filepath.IsLocal(rel) {
				continue
			}
			f, err := os.OpenInRoot(root, rel)
			if err != nil {
				return nil, err
			}
			data, err := io.ReadAll(coreio.NewLimitedReadCloser(f, maxImportBytes))
			_ = f.Close() //nolint:errcheck // read-only file
			if errors.Is(err, coreio.ErrReadLimitExceeded) {
				return nil, errImportTooLarge
			}
			if err != nil {
				return nil, err
			}
			return io.NopCloser(bytes.NewReader(data)), nil
		}
		return nil, fs.ErrNotExist
	}
}

// enrichHint swaps in the auto-walk-aware hint for missing-import diagnostics.
func enrichHint(
	d entities.CompileDiagnostic,
	layout *protosource.ResolvedLayout,
) entities.CompileDiagnostic {
	if d.MissingImport != "" {
		d.Hint = autoWalkHint(d.MissingImport, layout)
	}
	return d
}

// filterExcluded drops files under any excluded prefix ("gen" excludes "gen"
// and "gen/...").
func filterExcluded(files []entities.ProtoFileEntry, prefixes []string) ([]entities.ProtoFileEntry, int) {
	if len(prefixes) == 0 {
		return files, 0
	}
	kept := files[:0:0]
	excluded := 0
	for _, f := range files {
		drop := slices.ContainsFunc(prefixes, func(p string) bool {
			return protosource.UnderDir(f.Path, p)
		})
		if drop {
			excluded++
			continue
		}
		kept = append(kept, f)
	}
	return kept, excluded
}

// DescriptorSet serializes the compiled files and everything they import.
func (o *Output) DescriptorSet() ([]byte, error) {
	descSet := &descriptorpb.FileDescriptorSet{}

	// Collect all file descriptors including dependencies.
	seen := make(map[string]bool)
	var addFile func(fd protoreflect.FileDescriptor)
	addFile = func(fd protoreflect.FileDescriptor) {
		name := fd.Path()
		if seen[name] {
			return
		}
		seen[name] = true

		// Add dependencies first.
		imports := fd.Imports()
		for i := range imports.Len() {
			addFile(imports.Get(i).FileDescriptor)
		}

		// Convert to FileDescriptorProto.
		fdp := protodesc.ToFileDescriptorProto(fd)
		fdp.SourceCodeInfo = protoschema.KeepComments(fdp.SourceCodeInfo)

		descSet.File = append(descSet.File, fdp)
	}

	for _, fd := range o.FDS {
		addFile(fd)
	}

	data, err := proto.Marshal(descSet)
	if err != nil {
		return nil, coreerrs.WrapOperation(err, "marshal descriptor set")
	}

	return data, nil
}

// MessageTypes returns the full names of all messages of the compiled files, nested ones included.
func (o *Output) MessageTypes() []string {
	var types []string
	seen := make(map[string]bool)

	var addMessage func(md protoreflect.MessageDescriptor)
	addMessage = func(md protoreflect.MessageDescriptor) {
		fullName := string(md.FullName())
		if seen[fullName] {
			return
		}
		seen[fullName] = true
		types = append(types, fullName)

		// Add nested messages.
		nested := md.Messages()
		for i := range nested.Len() {
			addMessage(nested.Get(i))
		}
	}

	for _, fd := range o.FDS {
		msgs := fd.Messages()
		for i := range msgs.Len() {
			addMessage(msgs.Get(i))
		}
	}

	return types
}
