// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package compiler

import (
	"bytes"
	"io"
	"regexp"
	"strings"

	"github.com/bufbuild/protocompile"
	"github.com/bufbuild/protocompile/parser"
	"github.com/bufbuild/protocompile/reporter"

	"google.golang.org/protobuf/types/descriptorpb"
)

// protocompile parses edition 2024 but refuses to compile it, because it does not check the naming style and the symbol
// visibility the edition adds. Neither changes how a message is encoded, so natscope compiles such files without these
// checks.
const unsupportedEdition = `edition "2024" not yet fully supported`

var edition2024 = regexp.MustCompile(`(?m)^\s*edition\s*=\s*["']2024["']\s*;`)

// editionResolver hands files of edition 2024 to the compiler already parsed.
type editionResolver struct {
	protocompile.Resolver
}

// FindFileByPath implements protocompile.Resolver.
func (r editionResolver) FindFileByPath(path string) (protocompile.SearchResult, error) {
	found, err := r.Resolver.FindFileByPath(path)
	if err != nil || found.Source == nil {
		return found, err
	}
	source, err := io.ReadAll(found.Source)
	if closer, ok := found.Source.(io.Closer); ok {
		_ = closer.Close() //nolint:errcheck // read-only file
	}
	if err != nil {
		return protocompile.SearchResult{}, err
	}
	found.Source = bytes.NewReader(source)
	if !edition2024.Match(source) {
		return found, nil
	}

	broken := false
	handler := reporter.NewHandler(reporter.NewReporter(func(e reporter.ErrorWithPos) error {
		broken = broken || !isUnsupportedEdition(e)
		return nil
	}, nil))
	file, err := parser.Parse(path, bytes.NewReader(source), handler)
	if err != nil {
		return found, nil //nolint:nilerr // the compiler parses the source again and reports the error with its place
	}
	parsed, _ := parser.ResultFromAST(file, true, handler) //nolint:errcheck // the error repeats what the handler was told
	if broken {
		return found, nil
	}
	parsed.FileDescriptorProto().Edition = descriptorpb.Edition_EDITION_2024.Enum()
	return protocompile.SearchResult{ParseResult: parsed}, nil
}

func isUnsupportedEdition(e reporter.ErrorWithPos) bool {
	return strings.Contains(e.Unwrap().Error(), unsupportedEdition)
}
