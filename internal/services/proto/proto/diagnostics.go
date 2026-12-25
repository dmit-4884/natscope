// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"fmt"
	"path"
	"sort"
	"strings"

	"github.com/bufbuild/protocompile/reporter"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protosource"
)

// collectingReporter captures every protocompile error/warning instead of
// aborting; Error() returns nil so the compiler keeps walking for full diagnostics.
type collectingReporter struct {
	errs     []reporter.ErrorWithPos
	warnings []reporter.ErrorWithPos
}

func (r *collectingReporter) Error(err reporter.ErrorWithPos) error {
	// A broken file of edition 2024 is reported for what is wrong with it, not for its edition.
	if isUnsupportedEdition(err) {
		return nil
	}
	r.errs = append(r.errs, err)
	return nil
}

func (r *collectingReporter) Warning(err reporter.ErrorWithPos) {
	r.warnings = append(r.warnings, err)
}

// summarizeDiagnostics produces a one-line health-badge message: first
// error-severity diagnostic, else a count summary.
func summarizeDiagnostics(diags []entities.CompileDiagnostic) string {
	for _, d := range diags {
		if d.Severity == entities.DiagnosticError && d.Message != "" {
			if d.File != "" {
				return fmt.Sprintf("%s: %s", d.File, d.Message)
			}
			return d.Message
		}
	}
	if len(diags) > 0 {
		return fmt.Sprintf("%d diagnostic(s)", len(diags))
	}
	return ""
}

// errorWithPosToDiagnostic converts a protocompile diagnostic into a
// CompileDiagnostic, surfacing "file not found" as MissingImport with a hint.
func errorWithPosToDiagnostic(e reporter.ErrorWithPos, sev entities.DiagnosticSeverity) entities.CompileDiagnostic {
	pos := e.GetPosition()
	underlying := e.Unwrap()
	msg := underlying.Error()

	d := entities.CompileDiagnostic{
		Severity: sev,
		File:     pos.Filename,
		Line:     pos.Line,
		Column:   pos.Col,
		Message:  msg,
	}

	d.MissingImport = extractMissingImport(msg)
	return d
}

// extractMissingImport pulls the import path from an unresolved-import
// diagnostic ("" if unmatched); handles protocompile's two v0.14.x error formats.
func extractMissingImport(msg string) string {
	if rest, ok := strings.CutPrefix(msg, "file not found: "); ok {
		return strings.TrimSpace(rest)
	}
	const prefix = `could not resolve path "`
	if _, after, ok := strings.Cut(msg, prefix); ok {
		rest := after
		if j := strings.Index(rest, `"`); j > 0 {
			return rest[:j]
		}
	}
	return ""
}

// autoWalkHint builds a missing-import hint for the auto-walk flow, covering
// mixed import styles, shadowed well-known types, or a genuinely absent file.
func autoWalkHint(missing string, layout *protosource.ResolvedLayout) string {
	base := path.Base(missing)
	var sameBase []string
	for key := range layout.Srcs {
		if path.Base(key) == base {
			sameBase = append(sameBase, key)
		}
	}
	sort.Strings(sameBase)

	switch {
	case len(layout.Missing) > 0:
		return fmt.Sprintf("the source has no directory %s: correct its Import Roots", strings.Join(layout.Missing, ", "))
	case len(sameBase) > 0:
		roots := strings.Join(layout.Roots, ", ")
		if roots == "" {
			roots = "<source root>"
		}
		return fmt.Sprintf(
			"the file is there under the import path %q (roots: %s, %s). The source mixes import styles: "+
				"write the import relative to a root, or set the Import Roots of the source",
			sameBase[0], roots, layout.Origin)
	case strings.HasPrefix(missing, "google/protobuf/"):
		return "well-known types resolve automatically; if this fails, a vendored copy may be shadowing them"
	default:
		return fmt.Sprintf(
			"%q is not in the source (roots: %s): add the file, name its buf module in buf.lock, or set the Import Roots of the source",
			missing, layout.Origin)
	}
}
