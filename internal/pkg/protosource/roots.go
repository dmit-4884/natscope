// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package protosource reads trees of .proto files: import roots, buf configs and the modules a buf.lock names.
package protosource

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"

	atlasslices "github.com/altessa-s/go-atlas-core/collections/slices"
)

// NormalizeRoots makes paths of a source written by hand slash-relative to its root ("./gen/" is "gen"), without the
// root itself and duplicates. First occurrence wins.
func NormalizeRoots(in []string) []string {
	var out []string
	for _, r := range in {
		if r = cleanRelPath(r); r != "" && !slices.Contains(out, r) {
			out = append(out, r)
		}
	}
	return out
}

// RootsOrigin names the ladder tier that produced the roots.
type RootsOrigin string

const (
	RootsOriginManual   RootsOrigin = "manual"
	RootsOriginBuf      RootsOrigin = "buf"
	RootsOriginInferred RootsOrigin = "inferred"
)

// ResolvedLayout is the deterministic compilation layout for one source.
type ResolvedLayout struct {
	Origin  RootsOrigin
	Roots   []string          // roots; implicit "" never listed
	Missing []string          // manual roots that hold no file
	Srcs    map[string]string // canonical import path -> content
	Targets []string          // sorted compile targets (canonical keys)
	Locks   [][]byte          // raw buf.lock contents, when captured
	Diags   []entities.CompileDiagnostic
}

// ResolveLayout runs the ladder: manual roots, then buf config, then
// import-suffix inference. See docs/auto-walk-audit.md §5.2.
func ResolveLayout(
	files []entities.ProtoFileEntry,
	manualRoots []string,
	configs []entities.ProtoFileEntry,
) *ResolvedLayout {
	if len(files) == 0 {
		return &ResolvedLayout{Diags: []entities.CompileDiagnostic{{
			Severity: entities.DiagnosticError,
			Message:  "no .proto files to compile",
			Hint:     "check the path of the source and its Exclude Prefixes",
		}}}
	}

	locks := collectLocks(configs)

	if roots := NormalizeRoots(manualRoots); len(roots) > 0 {
		srcs, targets, diags := applyRoots(files, roots, nil)
		missing := UnmatchedPaths(roots, files)
		for _, r := range missing {
			diags = append(diags, entities.CompileDiagnostic{
				Severity: entities.DiagnosticWarning,
				Message:  fmt.Sprintf("the source has no .proto files in %q, one of its Import Roots", r),
				Hint:     "Import Roots are directories inside the source, like proto",
			})
		}
		return &ResolvedLayout{
			Origin:  RootsOriginManual,
			Roots:   roots,
			Missing: missing,
			Srcs:    srcs,
			Targets: targets,
			Locks:   locks,
			Diags:   diags,
		}
	}

	if buf, ok := DetectBufLayout(configs); ok {
		roots := make([]string, 0, len(buf.Modules))
		for _, m := range buf.Modules {
			roots = append(roots, m.Root)
		}
		srcs, targets, diags := applyRoots(files, roots, buf.Modules)
		return &ResolvedLayout{
			Origin:  RootsOriginBuf,
			Roots:   NormalizeRoots(roots),
			Srcs:    srcs,
			Targets: targets,
			Locks:   buf.Locks,
			Diags:   diags,
		}
	}

	roots, infDiags := inferRoots(files)
	srcs, targets, applyDiags := applyRoots(files, roots, nil)
	return &ResolvedLayout{
		Origin: RootsOriginInferred, Roots: roots,
		Srcs: srcs, Targets: targets, Locks: locks,
		Diags: append(infDiags, applyDiags...),
	}
}

func collectLocks(configs []entities.ProtoFileEntry) [][]byte {
	return atlasslices.ToWithFilter(configs,
		func(c entities.ProtoFileEntry) bool { return strings.HasSuffix(c.Path, "buf.lock") },
		func(c entities.ProtoFileEntry) []byte { return []byte(c.Content) },
	)
}

// inferRoots infers import roots from suffix matches: an import satisfied by
// "src/a/b.proto" proves "src" is a root. Ties prefer the deepest path.
func inferRoots(files []entities.ProtoFileEntry) ([]string, []entities.CompileDiagnostic) {
	contentByPath := make(map[string]string, len(files))
	for _, f := range files {
		contentByPath[f.Path] = f.Content
	}

	importSet := map[string]bool{}
	for _, f := range files {
		for _, imp := range ExtractImports(f.Content) {
			importSet[imp] = true
		}
	}
	imports := make([]string, 0, len(importSet))
	for imp := range importSet {
		imports = append(imports, imp)
	}
	sort.Strings(imports) // deterministic order

	rootSet := map[string]bool{}
	var diags []entities.CompileDiagnostic

	for _, imp := range imports {
		if _, exact := contentByPath[imp]; exact {
			continue // import is already source-root-relative; root "" is implicit
		}
		suffix := "/" + imp
		var candidates []string
		for p := range contentByPath {
			if strings.HasSuffix(p, suffix) {
				candidates = append(candidates, p)
			}
		}
		if len(candidates) == 0 {
			continue // WKT / BSR dep / genuinely missing — the compiler will report it precisely
		}
		sort.Strings(candidates) // deterministic before choosing
		chosen := chooseDeepest(candidates)
		if len(candidates) > 1 && !allSameContent(candidates, contentByPath) {
			diags = append(diags, entities.CompileDiagnostic{
				Severity: entities.DiagnosticWarning,
				Message: fmt.Sprintf("import %q matches multiple files (%s); using %q",
					imp, strings.Join(candidates, ", "), chosen),
				Hint: "if the wrong file was chosen, set the Import Roots of the source",
			})
		}
		rootSet[chosen[:len(chosen)-len(suffix)]] = true
	}

	roots := make([]string, 0, len(rootSet))
	for r := range rootSet {
		roots = append(roots, r)
	}
	sort.Strings(roots)
	return roots, diags
}

// chooseDeepest prefers the path with the most segments; ties break to the
// lexicographically smallest (pre-sorted, so first wins).
func chooseDeepest(cands []string) string {
	best := cands[0]
	for _, c := range cands[1:] {
		if strings.Count(c, "/") > strings.Count(best, "/") {
			best = c
		}
	}
	return best
}

func allSameContent(paths []string, contentByPath map[string]string) bool {
	first := contentByPath[paths[0]]
	for _, p := range paths[1:] {
		if contentByPath[p] != first {
			return false
		}
	}
	return true
}

// UnmatchedPaths returns the paths that none of the files is or lies under.
func UnmatchedPaths(paths []string, files []entities.ProtoFileEntry) []string {
	var out []string
	for _, p := range paths {
		if !slices.ContainsFunc(files, func(f entities.ProtoFileEntry) bool { return UnderDir(f.Path, p) }) {
			out = append(out, p)
		}
	}
	return out
}

// applyRoots resolves each file's canonical import path by stripping its longest matching root. A file outside every root
// keeps its path, unless the roots are those of buf modules: then it is skipped with a note, like one its module excludes.
func applyRoots(
	files []entities.ProtoFileEntry,
	roots []string,
	modules []BufModule,
) (map[string]string, []string, []entities.CompileDiagnostic) {
	sorted := append([]string(nil), roots...)
	sort.Slice(sorted, func(i, j int) bool { return len(sorted[i]) > len(sorted[j]) })

	srcs := make(map[string]string, len(files))
	keyOwner := make(map[string]string, len(files))
	var targets []string
	var diags []entities.CompileDiagnostic

	for _, f := range files {
		key := f.Path
		root := slices.IndexFunc(sorted, func(r string) bool { return UnderDir(f.Path, r) })
		if root >= 0 {
			key = strings.TrimPrefix(f.Path[len(sorted[root]):], "/")
		}
		if len(modules) > 0 {
			skipped := ""
			switch {
			case root < 0:
				skipped = "outside the modules of the buf config; skipped"
			case !slices.ContainsFunc(modules, func(m BufModule) bool { return m.Root == sorted[root] && m.has(f.Path) }):
				skipped = "excluded by the buf config; skipped"
			}
			if skipped != "" {
				diags = append(diags, entities.CompileDiagnostic{Severity: entities.DiagnosticInfo, File: f.Path, Message: skipped})
				continue
			}
		}
		if owner, dup := keyOwner[key]; dup {
			if srcs[key] == f.Content {
				diags = append(diags, entities.CompileDiagnostic{
					Severity: entities.DiagnosticInfo,
					File:     f.Path,
					Message:  fmt.Sprintf("identical duplicate of %s at import path %q; deduplicated", owner, key),
				})
				continue
			}
			diags = append(diags, entities.CompileDiagnostic{
				Severity: entities.DiagnosticError,
				File:     f.Path,
				Message: fmt.Sprintf(
					"import path collision: %q resolves to both %s and %s with different contents",
					key, owner, f.Path,
				),
				Hint: "rename one of the files, or set the Import Roots or Exclude Prefixes of the source",
			})
			continue
		}
		keyOwner[key] = f.Path
		srcs[key] = f.Content
		targets = append(targets, key)
	}
	sort.Strings(targets)
	return srcs, targets, diags
}
