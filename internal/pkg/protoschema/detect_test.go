// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protoschema_test

import (
	"bytes"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/protoschema"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema/prototest"

	"google.golang.org/protobuf/encoding/protowire"
)

const detectProto = `syntax = "proto3";
package det;
message User { string name = 1; int64 id = 2; string email = 3; }
message Note { string text = 1; }
message Point { double x = 1; double y = 2; }
message Series { int64 value = 1; repeated int64 history = 2; }
message Index { map<string, string> labels = 1; }
`

var detectTypes = []string{"det.Index", "det.Index.LabelsEntry", "det.Note", "det.Point", "det.Series", "det.User"}

func userPayload() []byte {
	var b []byte
	b = protowire.AppendTag(b, 1, protowire.BytesType)
	b = protowire.AppendString(b, "ann")
	b = protowire.AppendTag(b, 2, protowire.VarintType)
	b = protowire.AppendVarint(b, 7)
	b = protowire.AppendTag(b, 3, protowire.BytesType)
	return protowire.AppendString(b, "a@b")
}

func TestDetection_Types(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"det.proto": detectProto})

	t.Run("best match first", func(t *testing.T) {
		t.Parallel()
		got := protoschema.NewDetection(userPayload()).Types(schema, detectTypes, 10, false)
		require.Len(t, got, 2)
		assert.Equal(t, "det.User", string(got[0].Message.FullName()))
		assert.Equal(t, 93, got[0].Score)
		assert.Zero(t, got[0].UnknownBytes)
		assert.Equal(t, "det.Note", string(got[1].Message.FullName()))
		assert.Equal(t, 44, got[1].Score)
		assert.Equal(t, 7, got[1].UnknownBytes)
	})

	t.Run("map entries skipped", func(t *testing.T) {
		t.Parallel()
		var b []byte
		b = protowire.AppendTag(b, 1, protowire.BytesType)
		b = protowire.AppendString(b, "a")
		b = protowire.AppendTag(b, 2, protowire.BytesType)
		b = protowire.AppendString(b, "b")

		got := protoschema.NewDetection(b).Types(schema, detectTypes, 10, false)
		require.Len(t, got, 1)
		assert.Equal(t, "det.Note", string(got[0].Message.FullName()))
	})

	t.Run("limit", func(t *testing.T) {
		t.Parallel()
		got := protoschema.NewDetection(userPayload()).Types(schema, detectTypes, 1, false)
		require.Len(t, got, 1)
		assert.Equal(t, "det.User", string(got[0].Message.FullName()))
	})

	t.Run("a payload with too many fields to show", func(t *testing.T) {
		t.Parallel()
		payload := bytes.Repeat([]byte{0x10, 0x01}, 200_000)
		_, _, err := protoschema.DecodeWire(payload)
		require.Error(t, err)

		got := protoschema.NewDetection(payload).Types(schema, detectTypes, 1, false)
		require.Len(t, got, 1)
		assert.Equal(t, "det.Series", string(got[0].Message.FullName()))
		assert.Zero(t, got[0].UnknownBytes)
	})

	t.Run("packed repeated field", func(t *testing.T) {
		t.Parallel()
		var b []byte
		b = protowire.AppendTag(b, 1, protowire.VarintType)
		b = protowire.AppendVarint(b, 1)
		b = protowire.AppendTag(b, 2, protowire.BytesType)
		b = protowire.AppendBytes(b, []byte{1, 2, 3})

		got := protoschema.NewDetection(b).Types(schema, detectTypes, 10, false)
		require.Len(t, got, 1)
		assert.Equal(t, "det.Series", string(got[0].Message.FullName()))
		assert.Equal(t, 92, got[0].Score)
	})

	t.Run("not protobuf", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, protoschema.NewDetection([]byte{0xff, 0xff, 0xff}).Types(schema, detectTypes, 10, false))
	})

	t.Run("no declared field", func(t *testing.T) {
		t.Parallel()
		b := protowire.AppendTag(nil, 9, protowire.VarintType)
		assert.Empty(t, protoschema.NewDetection(protowire.AppendVarint(b, 1)).Types(schema, detectTypes, 10, false))
	})

	t.Run("declared fields only", func(t *testing.T) {
		t.Parallel()
		got := protoschema.NewDetection(userPayload()).Types(schema, detectTypes, 10, true)
		require.Len(t, got, 1)
		assert.Equal(t, "det.User", string(got[0].Message.FullName()))
	})

	t.Run("unknown type names", func(t *testing.T) {
		t.Parallel()
		assert.Empty(t, protoschema.NewDetection(userPayload()).Types(schema, []string{"det.Missing"}, 10, false))
	})
}

// manyLists declares count types that all read a repeated number in field 1.
func manyLists(t *testing.T, count int) (*protoschema.Schema, []string) {
	t.Helper()
	var file strings.Builder
	file.WriteString("syntax = \"proto3\";\npackage many;\n")
	types := make([]string, count)
	for i := range types {
		types[i] = fmt.Sprintf("many.List%d", i)
		fmt.Fprintf(&file, "message List%d { repeated int64 ids = 1; string note = 2; }\n", i)
	}
	return prototest.Schema(t, map[string]string{"many.proto": file.String()}), types
}

func TestDetection_ReadsALargePayloadInPart(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"list.proto": `syntax = "proto3";
package list;
message Item { string name = 1; int64 id = 2; }
message Items { repeated Item items = 1; string next = 2; int64 total = 3; }
message Names { repeated string names = 1; string next = 2; int64 total = 3; }
`})
	item := protowire.AppendVarint(protowire.AppendTag(protowire.AppendString(protowire.AppendTag(nil, 1, protowire.BytesType), "ann"), 2, protowire.VarintType), 200)
	var payload []byte
	for len(payload) < 3<<20 {
		payload = protowire.AppendBytes(protowire.AppendTag(payload, 1, protowire.BytesType), item)
	}
	payload = protowire.AppendString(protowire.AppendTag(payload, 2, protowire.BytesType), "page-2")
	payload = protowire.AppendVarint(protowire.AppendTag(payload, 3, protowire.VarintType), 7)

	detection := protoschema.NewDetection(payload)
	got := detection.Types(schema, []string{"list.Item", "list.Items", "list.Names"}, 5, true)
	require.Len(t, got, 1)
	assert.Equal(t, "list.Items", string(got[0].Message.FullName()))
	assert.Equal(t, 93, got[0].Score, "the fields after the long list count too")
	assert.False(t, detection.CutShort)

	whole, ok := detection.Whole(schema, got[0])
	require.True(t, ok)
	assert.Equal(t, got[0], whole)

	broken := protowire.AppendBytes(protowire.AppendTag(payload, 1, protowire.BytesType), []byte{0xff})
	_, ok = protoschema.NewDetection(broken).Whole(schema, got[0])
	assert.False(t, ok, "the part of the payload that was not tried breaks")
}

func TestDetection_StopsAtTheLimitOfWork(t *testing.T) {
	t.Parallel()
	schema, types := manyLists(t, 300)
	dense := bytes.Repeat([]byte{0x08, 0x01}, 2<<20)

	detection := protoschema.NewDetection(dense)
	got := detection.Types(schema, types, len(types), true)
	assert.True(t, detection.CutShort)
	assert.Less(t, len(got), 100)
	assert.Empty(t, detection.Types(schema, types, len(types), true), "all schemas share the limit")

	small := protoschema.NewDetection(dense[:2_000])
	assert.Len(t, small.Types(schema, types, len(types), true), len(types))
	assert.False(t, small.CutShort)
}
