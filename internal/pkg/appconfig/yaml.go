// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package appconfig

import (
	"os"
	"strings"

	"github.com/altessa-s/go-nomos/loader/backend/yaml3"
)

// literalDollar stands in for "$$" while the loader replaces the variables of a file: it has no escape for a dollar sign
// there, only in the values of environment variables. No config file holds a NUL byte.
const literalDollar = "\x00dollar\x00"

// yamlBackend is the YAML backend with "$$" for a literal dollar sign.
type yamlBackend struct {
	yaml3.Backend
}

// PreprocessIn runs before the variables of a file are replaced.
func (b *yamlBackend) PreprocessIn(content, currentDir string, root *os.Root, rootDir string, maxBytes int64) (string, error) {
	out, err := b.Backend.PreprocessIn(content, currentDir, root, rootDir, maxBytes)
	return strings.ReplaceAll(out, "$$", literalDollar), err
}

// PrepareDocument runs after them.
func (b *yamlBackend) PrepareDocument(content string) string {
	return b.Backend.PrepareDocument(strings.ReplaceAll(content, literalDollar, "$"))
}
