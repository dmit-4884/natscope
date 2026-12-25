// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package compiler

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/dmit-4884/natscope/internal/pkg/protosource"
)

func TestAutoWalkHint(t *testing.T) {
	layout := &protosource.ResolvedLayout{
		Origin: protosource.RootsOriginInferred,
		Roots:  []string{"proto"},
		Srcs: map[string]string{
			"common/types.proto": "x",
			"api/svc.proto":      "y",
		},
	}

	t.Run("mixed import style detected by basename", func(t *testing.T) {
		h := autoWalkHint("proto/common/types.proto", layout)
		assert.Contains(t, h, `"common/types.proto"`)
		assert.Contains(t, h, "proto") // mentions a detected root
	})

	t.Run("wkt missing", func(t *testing.T) {
		h := autoWalkHint("google/protobuf/timestamp.proto", layout)
		assert.Contains(t, h, "well-known")
	})

	t.Run("import roots that are not there", func(t *testing.T) {
		wrong := *layout
		wrong.Missing = []string{"nope"}
		assert.Contains(t, autoWalkHint("common/types.proto", &wrong), "no directory nope")
	})

	t.Run("genuinely missing", func(t *testing.T) {
		h := autoWalkHint("nowhere/else.proto", layout)
		assert.Contains(t, h, "Import Roots")
	})
}
