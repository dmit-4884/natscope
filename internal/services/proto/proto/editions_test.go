// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"
)

func TestCompile_Edition2024(t *testing.T) {
	t.Parallel()
	s := newBareService()
	src := &entities.ProtoSource{Name: "t", SourceType: entities.SourceTypeLocal, Enabled: true}
	const options = `syntax = "proto2";
package opts;
import "google/protobuf/descriptor.proto";
extend google.protobuf.FieldOptions { optional string note = 50001; }
`
	const file = `// The newest edition.
edition = "2024";
package ed.v1;

import option "opts/opts.proto";
import "shared/shared.proto";

option features.field_presence = IMPLICIT;
option features.enforce_naming_style = STYLE_LEGACY;

export message Order {
  string id = 1 [(opts.note) = "key"];
  int32 count = 2 [features.field_presence = EXPLICIT];
  repeated int32 sizes = 3;
  shared.Money price = 4;
  Kind kind = 5;
  local message Inner { bool on = 1; }
  Inner inner = 6;
}

local enum Kind { KIND_UNKNOWN = 0; KIND_BIG = 1; }
`
	files := []entities.ProtoFileEntry{
		{Path: "ed/v1/ed.proto", Content: file},
		{Path: "opts/opts.proto", Content: options},
		{Path: "shared/shared.proto", Content: "edition = \"2023\";\npackage shared;\nmessage Money { int64 units = 1; }\n"},
		{Path: "old.proto", Content: "syntax = \"proto3\";\nimport \"ed/v1/ed.proto\";\nmessage Old { ed.v1.Order order = 1; }\n"},
	}

	out, err := s.compile(t.Context(), src, &entities.ProtoFileSet{Files: files}, "")
	require.NoError(t, err)
	require.False(t, out.HasErrors(), "%v", out.Diags)

	set, err := s.serialize(out.FDS)
	require.NoError(t, err)
	schema, err := protoschema.ParseSchema(set)
	require.NoError(t, err)
	md, ok := schema.Message("ed.v1.Order")
	require.True(t, ok)
	assert.False(t, md.Fields().ByName("id").HasPresence(), "the features of the file count")
	assert.True(t, md.Fields().ByName("count").HasPresence(), "so do the features of a field")
	got := schema.Decode(md, []byte{0x0a, 2, 'o', '1', 0x1a, 2, 1, 2, 0x28, 1, 0x32, 2, 0x08, 1})
	assert.JSONEq(t, `{"id":"o1","count":null,"sizes":[1,2],"price":null,"kind":"KIND_BIG","inner":{"on":true}}`, string(got.JSON))

	files[0].Content = "edition = \"2024\";\npackage ed.v1;\nmessage Order {\n  Missing id = 1;\n}\n"
	broken, err := s.compile(t.Context(), src, &entities.ProtoFileSet{Files: files[:1]}, "")
	require.NoError(t, err)
	require.Len(t, broken.Diags, 1, "only what is wrong with the file: %v", broken.Diags)
	assert.Contains(t, broken.Diags[0].Message, "Missing")
	assert.Equal(t, 4, broken.Diags[0].Line)

	files[0].Content = "edition = \"2024\";\npackage ed.v1;\nmessage Order {\n  string id = ;\n}\n"
	syntax, err := s.compile(t.Context(), src, &entities.ProtoFileSet{Files: files[:1]}, "")
	require.NoError(t, err)
	require.Len(t, syntax.Diags, 1, "%v", syntax.Diags)
	assert.Equal(t, 4, syntax.Diags[0].Line)
}
