// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sqlite

import (
	"encoding/json"
	"time"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/types/ptr"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite/sqlcgen"
)

// secretToken is the name of a source's token in the vault.
const secretToken = "token"

// diagnostic is an element of the compile_diagnostics column.
type diagnostic struct {
	Severity      entities.DiagnosticSeverity `json:"severity"`
	File          string                      `json:"file,omitempty"`
	Line          int                         `json:"line,omitempty"`
	Column        int                         `json:"column,omitempty"`
	Message       string                      `json:"message"`
	MissingImport string                      `json:"missingImport,omitempty"`
	Hint          string                      `json:"hint,omitempty"`
}

func toSource(r sqlcgen.SourceRow, secrets map[string]string) (*entities.ProtoSource, error) {
	lastCompile, err := toCompileResult(r)
	if err != nil {
		return nil, err
	}
	source := &entities.ProtoSource{
		Id:              r.ID,
		CreatedAt:       time.UnixMilli(r.CreatedAt).UTC(),
		UpdatedAt:       time.UnixMilli(r.UpdatedAt).UTC(),
		Name:            r.Name,
		SourceType:      entities.SourceType(r.SourceType),
		Enabled:         r.Enabled,
		Repository:      r.Repository,
		Token:           ptr.WrapNonZero(secrets[secretToken]),
		LocalPath:       r.LocalPath,
		WatcherEnabled:  r.WatcherEnabled,
		ImportRoots:     r.ImportRoots,
		ExcludePrefixes: r.ExcludePrefixes,
		LastCompile:     lastCompile,
	}
	if r.RefName != nil {
		source.SelectedRef = &entities.ProtoRef{
			Name:     *r.RefName,
			Kind:     entities.RefKind(ptr.Unwrap(r.RefKind)),
			Revision: ptr.Unwrap(r.RefRevision),
		}
	}
	if r.ActiveRevision != nil {
		source.ActiveSchema = &entities.SchemaRevision{
			Revision:     *r.ActiveRevision,
			Fingerprint:  ptr.Unwrap(r.ActiveFingerprint),
			CompiledAt:   ptr.Unwrap(r.ActiveCompiledAt),
			MessageCount: ptr.Unwrap(r.ActiveMessageCount),
			Active:       true,
		}
	}
	return source, nil
}

func toCompileResult(r sqlcgen.SourceRow) (*entities.ProtoCompileResult, error) {
	if r.CompiledAt == nil {
		return nil, nil //nolint:nilnil // a source nobody compiled has no result
	}
	var diagnostics []diagnostic
	if err := json.Unmarshal([]byte(ptr.Unwrap(r.CompileDiagnostics)), &diagnostics); err != nil {
		return nil, err
	}
	var roots []string
	if r.CompileRoots != nil {
		roots = *r.CompileRoots
	}
	return &entities.ProtoCompileResult{
		At:           *r.CompiledAt,
		Ok:           ptr.Unwrap(r.CompileOk),
		Error:        r.CompileError,
		MessageCount: ptr.Unwrap(r.CompileMessageCount),
		FileCount:    ptr.Unwrap(r.CompileFileCount),
		Diagnostics:  slices.To(diagnostics, func(d diagnostic) entities.CompileDiagnostic { return entities.CompileDiagnostic(d) }),
		Roots:        roots,
		RootsOrigin:  ptr.Unwrap(r.CompileRootsOrigin),
	}, nil
}

func fromSource(s *entities.ProtoSource) (sqlcgen.PutSourceParams, error) {
	params := sqlcgen.PutSourceParams{
		ID:              s.Id,
		Name:            s.Name,
		SourceType:      string(s.SourceType),
		Enabled:         s.Enabled,
		Repository:      s.Repository,
		LocalPath:       s.LocalPath,
		WatcherEnabled:  s.WatcherEnabled,
		ImportRoots:     s.ImportRoots,
		ExcludePrefixes: s.ExcludePrefixes,
		CreatedAt:       s.CreatedAt.UnixMilli(),
		UpdatedAt:       s.UpdatedAt.UnixMilli(),
	}
	if ref := s.SelectedRef; ref != nil {
		params.RefName = &ref.Name
		params.RefKind = new(string(ref.Kind))
		params.RefRevision = &ref.Revision
	}
	if active := s.ActiveSchema; active != nil {
		params.ActiveRevision = &active.Revision
		params.ActiveFingerprint = &active.Fingerprint
		params.ActiveCompiledAt = &active.CompiledAt
		params.ActiveMessageCount = &active.MessageCount
	}
	if compile := s.LastCompile; compile != nil {
		diagnostics, err := encodeDiagnostics(compile.Diagnostics)
		if err != nil {
			return sqlcgen.PutSourceParams{}, err
		}
		params.CompiledAt = &compile.At
		params.CompileOk = &compile.Ok
		params.CompileError = compile.Error
		params.CompileMessageCount = &compile.MessageCount
		params.CompileFileCount = &compile.FileCount
		params.CompileDiagnostics = &diagnostics
		params.CompileRoots = new(sqlitedb.Strings(compile.Roots))
		params.CompileRootsOrigin = &compile.RootsOrigin
	}
	return params, nil
}

func encodeDiagnostics(diagnostics []entities.CompileDiagnostic) (string, error) {
	items := make([]diagnostic, len(diagnostics))
	for i, d := range diagnostics {
		items[i] = diagnostic(d)
	}
	text, err := json.Marshal(items)
	return string(text), err
}

// secretsOf collects the secrets that are set.
func secretsOf(s *entities.ProtoSource) map[string]string {
	token := ptr.Unwrap(s.Token)
	if token == "" {
		return nil
	}
	return map[string]string{secretToken: token}
}
