// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/altessa-s/go-atlas-core/encoding/hash"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"
)

const (
	maxUploadFileBytes  = 5 << 20
	maxUploadTotalBytes = 24 << 20
	uploadRevisionChars = 12
)

var uploadConfigNames = []string{"buf.yaml", "buf.work.yaml", "buf.lock"}

// UploadSchema makes uploaded .proto files, or a compiled descriptor set, the active schema of an upload source.
func (s *Service) UploadSchema(
	ctx context.Context,
	sourceID string,
	upload entities.SchemaUpload,
) (*entities.ProtoSource, *entities.CompileOutcome, error) {
	unlock, err := s.compileLocks.Lock(ctx, sourceID)
	if err != nil {
		return nil, nil, err
	}
	defer unlock()
	defer s.activity.build(sourceID)()

	src, err := s.uploadSource(ctx, sourceID)
	if err != nil {
		return nil, nil, err
	}
	b, fileSet, err := s.buildUpload(ctx, src, upload)
	if err != nil {
		s.recordCompile(ctx, sourceID, b)
		return nil, nil, err
	}
	if err = s.install(ctx, sourceID, b, fileSet, nil); err != nil {
		return nil, nil, err
	}
	if b.schema != nil {
		s.logger.InfoContext(ctx, "uploaded proto schema",
			slog.String("source_id", sourceID),
			slog.String("revision", b.schema.Revision),
			slog.Int("message_types", len(b.schema.MessageTypes)))
	}
	updated, err := s.GetSource(ctx, sourceID)
	return updated, b.outcome(), err
}

// CreateUploaded creates an upload source together with its schema, or neither when that does not compile.
func (s *Service) CreateUploaded(
	ctx context.Context,
	in *entities.ProtoSourceCreate,
	upload entities.SchemaUpload,
) (*entities.ProtoSource, *entities.CompileOutcome, error) {
	if err := s.ValidateCreateSource(in); err != nil {
		return nil, nil, err
	}
	if in.SourceType != entities.SourceTypeUpload {
		return nil, nil, errs.InvalidRequest("only a source of the upload type takes uploaded schemas")
	}
	b, fileSet, err := s.buildUpload(ctx, newSource(in), upload)
	if err != nil {
		return nil, nil, err
	}
	if b.schema == nil {
		return nil, b.outcome(), nil
	}
	source, err := s.CreateSource(ctx, in)
	if err != nil {
		return nil, nil, err
	}
	b.schema.SourceID = source.Id
	if fileSet != nil {
		fileSet.SourceID = source.Id
	}
	if err = s.install(ctx, source.Id, b, fileSet, nil); err != nil {
		return nil, nil, errors.Join(err, s.DeleteSource(context.WithoutCancel(ctx), source.Id))
	}
	source, err = s.GetSource(ctx, source.Id)
	return source, b.outcome(), err
}

// BuildUpload builds the schema of upload as UploadSchema would for source, without storing anything.
func (s *Service) BuildUpload(
	ctx context.Context,
	source *entities.ProtoSource,
	upload entities.SchemaUpload,
) (*entities.BuiltSchema, error) {
	b, fileSet, err := s.buildUpload(ctx, source, upload)
	if err != nil {
		return nil, err
	}
	if b.schema == nil {
		return nil, errs.InvalidRequest("%s", b.problem)
	}
	return &entities.BuiltSchema{Descriptor: b.schema, Files: fileSet, Result: b.result()}, nil
}

// UploadRevision is the revision the schema of upload gets.
func (s *Service) UploadRevision(upload entities.SchemaUpload) (string, error) {
	if upload.DescriptorSet == nil {
		files, configs, _ := sortUpload(upload.Files)
		return uploadRevision(files, configs), nil
	}
	set, _, err := protoschema.NormalizeDescriptorSet(upload.DescriptorSet)
	if err != nil {
		return "", errs.InvalidRequest("not a valid descriptor set: %v", err)
	}
	return hash.SHA256HexBytes(set)[:uploadRevisionChars], nil
}

// UploadedSchema returns what was uploaded for the active schema of an upload source.
func (s *Service) UploadedSchema(ctx context.Context, sourceID string) (*entities.SchemaUpload, error) {
	src, err := s.uploadSource(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	if src.ActiveSchema == nil {
		return nil, errs.ErrMappingSelectionMissing
	}
	fileSet, err := s.fileSetsStorage.Get(ctx, sourceID, src.ActiveSchema.Revision)
	switch {
	case err == nil:
		return &entities.SchemaUpload{Files: slices.Concat(fileSet.Configs, fileSet.Files)}, nil
	case !errors.Is(err, errs.ErrProtoFileSetNotFound):
		return nil, err
	}
	d, err := s.descriptorsStorage.Get(ctx, sourceID, src.ActiveSchema.Revision)
	if err != nil {
		return nil, err
	}
	return &entities.SchemaUpload{DescriptorSet: d.DescriptorSet}, nil
}

func (s *Service) uploadSource(ctx context.Context, sourceID string) (*entities.ProtoSource, error) {
	src, err := s.sourcesStorage.Get(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	if src.SourceType != entities.SourceTypeUpload {
		return nil, errs.InvalidRequest("only a source of the upload type takes uploaded schemas")
	}
	return src, nil
}

// buildUpload builds the schema of what was uploaded, and returns the files to store with it unless it came compiled.
func (s *Service) buildUpload(
	ctx context.Context,
	src *entities.ProtoSource,
	upload entities.SchemaUpload,
) (*build, *entities.ProtoFileSet, error) {
	if upload.DescriptorSet != nil {
		return withMessages(buildUploadedSet(src.Id, upload.DescriptorSet)), nil, nil
	}
	files, configs, diags := sortUpload(upload.Files)
	if hasErrors(diags) {
		return failedBuild(diags, len(files)), nil, nil
	}
	fileSet := &entities.ProtoFileSet{
		SourceID:  src.Id,
		Revision:  uploadRevision(files, configs),
		Files:     files,
		Configs:   configs,
		FetchedAt: time.Now().UTC(),
	}
	b, err := s.buildFiles(ctx, src, fileSet, diags, "", "")
	return withMessages(b), fileSet, err
}

// withMessages fails a build that came out without a message type, as nothing decodes with it.
func withMessages(b *build) *build {
	if b.schema == nil || len(b.schema.MessageTypes) > 0 {
		return b
	}
	return failedBuild(append(b.diags, uploadError("", "the upload defines no message type, so nothing would decode with it")), b.files)
}

func buildUploadedSet(sourceID string, data []byte) *build {
	set, parsed, err := protoschema.NormalizeDescriptorSet(data)
	if err != nil {
		return failedBuild([]entities.CompileDiagnostic{{
			Severity: entities.DiagnosticError,
			Message:  "not a valid descriptor set: " + err.Error(),
			Hint:     "upload the output of `buf build -o schema.binpb` or `protoc --include_imports --descriptor_set_out`",
		}}, 0)
	}
	return buildSet(sourceID, hash.SHA256HexBytes(set)[:uploadRevisionChars], set, parsed, protoschema.OwnFiles(parsed))
}

// compileUpload builds the active schema of an upload source again from its files.
func (s *Service) compileUpload(ctx context.Context, sourceID string) (*entities.CompileOutcome, error) {
	unlock, err := s.compileLocks.Lock(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	defer unlock()

	src, err := s.uploadSource(ctx, sourceID)
	if err != nil {
		return nil, err
	}
	if src.ActiveSchema == nil {
		return nil, errs.InvalidRequest("the source has no schema yet: upload one first")
	}
	fileSet, err := s.fileSetsStorage.Get(ctx, src.Id, src.ActiveSchema.Revision)
	if errors.Is(err, errs.ErrProtoFileSetNotFound) {
		return nil, errs.InvalidRequest("an uploaded descriptor set is compiled already, there is nothing to refresh")
	}
	if err != nil {
		return nil, err
	}
	b, err := s.buildFiles(ctx, src, fileSet, nil, "", "")
	if err != nil {
		s.recordCompile(ctx, src.Id, b)
		return nil, err
	}
	return b.outcome(), s.install(ctx, src.Id, b, nil, nil)
}

func sortUpload(upload []entities.ProtoFileEntry) (files, configs []entities.ProtoFileEntry, diags []entities.CompileDiagnostic) {
	if len(upload) == 0 {
		return nil, nil, []entities.CompileDiagnostic{{Severity: entities.DiagnosticError, Message: "no files uploaded"}}
	}
	seen := make(map[string]bool, len(upload))
	total := 0
	for _, f := range upload {
		p, ok := cleanUploadPath(f.Path)
		size := len(f.Content)
		total += size
		switch {
		case !ok:
			diags = append(diags, uploadError(f.Path, "path must be relative and stay inside the upload"))
		case seen[p]:
			diags = append(diags, uploadError(p, "uploaded twice"))
		case size > maxUploadFileBytes:
			diags = append(diags, uploadError(p, fmt.Sprintf("file too large: %d bytes (max %d)", size, maxUploadFileBytes)))
		case slices.Contains(uploadConfigNames, path.Base(p)):
			configs = append(configs, entities.ProtoFileEntry{Path: p, Content: f.Content})
		case strings.HasSuffix(p, ".proto"):
			files = append(files, entities.ProtoFileEntry{Path: p, Content: f.Content})
		default:
			diags = append(diags, entities.CompileDiagnostic{Severity: entities.DiagnosticInfo, File: p, Message: "skipped: not a .proto or buf config file"})
		}
		seen[p] = true
	}
	if total > maxUploadTotalBytes {
		diags = append(diags, uploadError("", fmt.Sprintf("upload too large: %d bytes (max %d)", total, maxUploadTotalBytes)))
	}
	if len(files) == 0 && !hasErrors(diags) {
		diags = append(diags, uploadError("", "no .proto files uploaded"))
	}
	byPath := func(a, b entities.ProtoFileEntry) int { return cmp.Compare(a.Path, b.Path) }
	slices.SortFunc(files, byPath)
	slices.SortFunc(configs, byPath)
	return files, configs, diags
}

func cleanUploadPath(p string) (string, bool) {
	p = path.Clean(strings.ReplaceAll(strings.TrimSpace(p), `\`, "/"))
	if p == "." || p == ".." || strings.HasPrefix(p, "/") || strings.HasPrefix(p, "../") {
		return "", false
	}
	return p, true
}

func uploadError(file, msg string) entities.CompileDiagnostic {
	return entities.CompileDiagnostic{Severity: entities.DiagnosticError, File: file, Message: msg}
}

func hasErrors(diags []entities.CompileDiagnostic) bool {
	return slices.ContainsFunc(diags, func(d entities.CompileDiagnostic) bool { return d.Severity == entities.DiagnosticError })
}

func uploadRevision(files, configs []entities.ProtoFileEntry) string {
	return filesDigest(files, configs)[:uploadRevisionChars]
}

// filesDigest is the SHA-256 over the paths and contents of a source's files.
func filesDigest(files, configs []entities.ProtoFileEntry) string {
	var b strings.Builder
	for _, f := range slices.Concat(configs, files) {
		b.WriteString(f.Path)
		b.WriteByte(0)
		b.WriteString(f.Content)
		b.WriteByte(0)
	}
	return hash.SHA256HexBytes([]byte(b.String()))
}
