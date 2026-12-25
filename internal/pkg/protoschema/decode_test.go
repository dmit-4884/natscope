// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protoschema_test

import (
	"encoding/json"
	"math"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema/prototest"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/types/dynamicpb"
)

const decodeProto = `syntax = "proto3";
package demo;
import "google/protobuf/any.proto";
import "google/protobuf/duration.proto";
import "google/protobuf/empty.proto";
import "google/protobuf/field_mask.proto";
import "google/protobuf/struct.proto";
import "google/protobuf/timestamp.proto";
import "google/protobuf/wrappers.proto";
enum Color { COLOR_UNSPECIFIED = 0; COLOR_RED = 1; }
message Inner { string name = 1; int64 n = 2; }
message All {
  string id = 1;
  int64 big = 2;
  double ratio = 3;
  float small = 4;
  bytes raw = 5;
  Color color = 6;
  bool on = 7;
  repeated string tags = 8;
  map<string, Inner> by_name = 9;
  map<int32, string> by_number = 10;
  Inner inner = 11;
  optional string note = 12;
  oneof pick { string left = 13; Inner right = 14; }
  google.protobuf.Timestamp at = 15;
  google.protobuf.Duration took = 16;
  google.protobuf.FieldMask mask = 17;
  google.protobuf.Struct meta = 18;
  google.protobuf.Value value = 19;
  google.protobuf.Any body = 20;
  google.protobuf.StringValue wrapped = 21;
  google.protobuf.Empty nothing = 22;
  repeated int32 numbers = 23;
  uint64 huge = 24;
  repeated Inner inners = 25;
  google.protobuf.ListValue list = 26;
}
`

func bytesField(number protowire.Number, value []byte) []byte {
	return protowire.AppendBytes(protowire.AppendTag(nil, number, protowire.BytesType), value)
}

func varintField(number protowire.Number, value uint64) []byte {
	return protowire.AppendVarint(protowire.AppendTag(nil, number, protowire.VarintType), value)
}

func join(parts ...[]byte) []byte {
	var out []byte
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func decodeAs(t *testing.T, schema *protoschema.Schema, name string, data []byte) *protoschema.Decoded {
	t.Helper()
	md, ok := schema.Message(name)
	require.True(t, ok)
	return schema.Decode(md, data)
}

// The writer replaces protojson, so for a message protojson accepts both must say the same.
func TestSchema_DecodeWritesWhatProtojsonDoes(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"all.proto": decodeProto})
	md, _ := schema.Message("demo.All")

	for _, in := range []string{
		`{}`,
		`{"id":"a\"b\\c\n\u0001é😀</script>","big":"-9007199254740993","huge":"18446744073709551615","ratio":1e21,"small":0.1,"raw":"AP8=","color":"COLOR_RED","on":true}`,
		`{"ratio":1e-7,"small":3.4028235e38,"color":7,"tags":["","x"],"numbers":[1,-2],"note":"","left":""}`,
		`{"ratio":"NaN","small":"-Infinity","by_name":{"b":{"name":"B"},"a":{}},"by_number":{"10":"ten","-2":"minus","9":"nine"}}`,
		`{"right":{"n":"3"},"inner":{},"inners":[{"name":"x"},{}]}`,
		`{"at":"2026-01-02T03:04:05.006Z","took":"1.500s","mask":"a,b.cD","wrapped":"","nothing":{}}`,
		`{"meta":{"k":null,"list":[1,"two",{"deep":true}],"empty":{}},"value":null,"list":[1.5,[]]}`,
		`{"body":{"@type":"type.googleapis.com/demo.Inner","name":"in","n":"5"}}`,
		`{"body":{"@type":"type.googleapis.com/google.protobuf.Duration","value":"3s"},"value":{"a":[1]}}`,
		`{"body":{}}`,
	} {
		msg := dynamicpb.NewMessage(md)
		require.NoError(t, schema.ParseJSON([]byte(in), msg), in)
		wire, err := protoschema.EncodeBinary(msg)
		require.NoError(t, err)

		want, err := protojson.MarshalOptions{UseProtoNames: true, EmitUnpopulated: true, Resolver: schema.Types}.Marshal(msg)
		require.NoError(t, err)
		if value := md.Fields().ByName("value"); !msg.Has(value) {
			// protojson writes null, which would set the field when it is read back.
			fields := unmarshalFields(t, want)
			delete(fields, "value")
			want, err = json.Marshal(fields)
			require.NoError(t, err)
		}

		got := decodeAs(t, schema, "demo.All", wire)
		assert.JSONEq(t, string(want), string(got.JSON), in)
		assert.True(t, got.Complete(), "%s: %+v", in, got.Issues)
		assert.Equal(t, len(wire), got.ValidBytes)

		again := dynamicpb.NewMessage(md)
		require.NoError(t, schema.ParseJSON(got.JSON, again), string(got.JSON))
		back, err := protoschema.EncodeBinary(again)
		require.NoError(t, err)
		assert.Equal(t, wire, back, "the JSON reads back as the same message: %s", got.JSON)
	}
}

func TestSchema_DecodeKeepsTheFieldsAroundABadValue(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"all.proto": decodeProto})
	id := bytesField(1, []byte("ord-1"))
	tooLate := varintField(1, 1790000000000)

	tests := []struct {
		name    string
		payload []byte
		field   string
		want    string
		issue   entities.DecodeIssue
	}{
		{
			name: "milliseconds in a timestamp", payload: join(id, bytesField(15, tooLate)),
			field: "at", want: `{"seconds":"1790000000000","nanos":0}`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueInvalidValue, Path: "at",
				Detail: "not a valid google.protobuf.Timestamp, so its plain fields are shown: seconds out of range 1790000000000",
			},
		},
		{
			name: "duration with two signs", payload: join(id, bytesField(16, join(varintField(1, 1), varintField(2, math.MaxUint64)))),
			field: "took", want: `{"seconds":"1","nanos":-1}`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueInvalidValue, Path: "took",
				Detail: "not a valid google.protobuf.Duration, so its plain fields are shown: signs of seconds and nanos do not match",
			},
		},
		{
			name: "field mask in camel case", payload: join(id, bytesField(17, bytesField(1, []byte("fooBar")))),
			field: "mask", want: `{"paths":["fooBar"]}`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueInvalidValue, Path: "mask",
				Detail: `not a valid google.protobuf.FieldMask, so its plain fields are shown: paths contains irreversible value "fooBar"`,
			},
		},
		{
			name: "text that is not UTF-8", payload: join(id, bytesField(8, []byte{'a', 0xff})),
			field: "tags", want: `["a�"]`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueInvalidValue, Path: "tags[0]", Size: 2,
				Detail: "the text is not valid UTF-8: the bytes that do not read are shown as �",
			},
		},
		{
			name: "broken nested message", payload: join(id, bytesField(25, bytesField(1, []byte("ok"))), bytesField(25, join(varintField(2, 7), []byte{0x0a, 9}))),
			field: "inners", want: `[{"name":"ok","n":"0"},{"name":"","n":"7"}]`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueInvalidValue, Path: "inners[1]", Size: 2, Detail: "its last 2 bytes are not a protobuf field: unexpected EOF",
			},
		},
		{
			name: "bad value inside a map", payload: join(id, bytesField(9, join(bytesField(1, []byte("k")), bytesField(2, bytesField(1, []byte{0xff}))))),
			field: "by_name", want: `{"k":{"name":"�","n":"0"}}`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueInvalidValue, Path: "by_name[k].name", Size: 1,
				Detail: "the text is not valid UTF-8: the bytes that do not read are shown as �",
			},
		},
		{
			name: "any of a type the schemas lack", payload: join(id, bytesField(20, join(bytesField(1, []byte("type.googleapis.com/other.v1.Gone")), bytesField(2, []byte{0x0a, 3, 'a', 'b', 'c'})))),
			field: "body", want: `{"@type":"type.googleapis.com/other.v1.Gone","value":"CgNhYmM="}`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueUnresolvedAny, Path: "body", Size: 5,
				Detail: `the type "type.googleapis.com/other.v1.Gone" is not in the schemas, so its 5 bytes are shown as base64`,
			},
		},
		{
			name: "field of another type", payload: join(id, bytesField(2, []byte("inv-1"))),
			field: "big", want: `null`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueWrongType, Path: "big", Number: 2, WireType: entities.WireBytes, Size: 7,
				Detail: "field 2 is written as bytes, which does not fit int64 of the schema",
			},
		},
		{
			name: "field of another type in a nested message", payload: join(id, bytesField(11, varintField(1, 5))),
			field: "inner", want: `{"name":null,"n":"0"}`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueWrongType, Path: "inner.name", Number: 1, WireType: entities.WireVarint, Size: 2,
				Detail: "field 1 is written as varint, which does not fit string of the schema",
			},
		},
		{
			name: "number a Value cannot hold", payload: join(id, bytesField(19, protowire.AppendFixed64(protowire.AppendTag(nil, 2, protowire.Fixed64Type), math.Float64bits(math.Inf(1))))),
			field: "value", want: `"Infinity"`,
			issue: entities.DecodeIssue{
				Kind: entities.IssueInvalidValue, Path: "value", Detail: "google.protobuf.Value cannot hold the number +Inf",
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got := decodeAs(t, schema, "demo.All", tt.payload)
			require.NoError(t, got.Err)
			assert.True(t, got.Declared)
			fields := unmarshalFields(t, got.JSON)
			assert.JSONEq(t, `"ord-1"`, string(fields["id"]), "the other fields are still there")
			assert.JSONEq(t, tt.want, string(fields[tt.field]))
			assert.Equal(t, []entities.DecodeIssue{tt.issue}, got.Issues)
			assert.Equal(t, 1, got.IssueCount)
		})
	}
}

func TestSchema_DecodeUnknownFields(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"shop.proto": `syntax = "proto3";
package shop;
message Item { string sku = 1; }
message Order { string id = 1; repeated Item items = 2; map<string, Item> by_sku = 3; }
`})
	item := join(bytesField(1, []byte("a")), varintField(2, 5))
	got := decodeAs(t, schema, "shop.Order", join(
		bytesField(1, []byte("o1")), bytesField(2, item), bytesField(3, join(bytesField(1, []byte("a")), bytesField(2, item))), bytesField(4, []byte("rush")),
	))

	assert.Equal(t, []entities.DecodeIssue{
		{Kind: entities.IssueUnknownField, Path: "", Number: 4, WireType: entities.WireBytes, Size: 6},
		{Kind: entities.IssueUnknownField, Path: "items[0]", Number: 2, WireType: entities.WireVarint, Size: 2},
		{Kind: entities.IssueUnknownField, Path: "by_sku[a]", Number: 2, WireType: entities.WireVarint, Size: 2},
	}, got.Issues)
}

func TestSchema_DecodeStopsWhereThePayloadBreaks(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"all.proto": decodeProto})
	id := bytesField(1, []byte("ord-1"))

	got := decodeAs(t, schema, "demo.All", append(id, 0x42, 9, 'x'))
	require.Error(t, got.Err)
	assert.Equal(t, len(id), got.ValidBytes)
	assert.False(t, got.Complete())
	assert.JSONEq(t, `"ord-1"`, string(unmarshalFields(t, got.JSON)["id"]))

	foreign := decodeAs(t, schema, "demo.All", varintField(900, 1))
	require.NoError(t, foreign.Err)
	assert.False(t, foreign.Declared)
}

func TestSchema_DecodeListsOnlyTheFirstIssues(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"all.proto": decodeProto})
	var payload []byte
	for i := range protowire.Number(entities.MaxDecodeIssues + 7) {
		payload = append(payload, varintField(100+i, 1)...)
	}
	got := decodeAs(t, schema, "demo.All", payload)
	assert.Len(t, got.Issues, entities.MaxDecodeIssues)
	assert.Equal(t, entities.MaxDecodeIssues+7, got.IssueCount)
}

func TestSchema_DecodeProto2(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"old.proto": `syntax = "proto2";
package old;
import "google/protobuf/struct.proto";
message Old {
  required string id = 1;
  optional int32 count = 2 [default = 5];
  optional google.protobuf.Value any_value = 3;
  optional group Detail = 4 { optional string text = 1; }
  extensions 100 to 200;
}
extend Old { optional string extra = 100; }
`})

	got := decodeAs(t, schema, "old.Old", join(varintField(2, 1), bytesField(100, []byte("x"))))
	assert.JSONEq(t, `{"id":null,"count":1,"Detail":null,"[old.extra]":"x"}`, string(got.JSON), "an unset Value stays out")
	assert.Equal(t, []entities.DecodeIssue{
		{Kind: entities.IssueInvalidValue, Path: "id", Detail: "the required field is missing"},
	}, got.Issues)
}

func TestSchema_DecodeSearchesDeepNestingWithinBounds(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"n.proto": `syntax = "proto3";
package n;
message Node { string name = 1; Node next = 2; }
`})
	payload := bytesField(1, []byte{0xff})
	for range 200 {
		payload = bytesField(2, payload)
	}
	got := decodeAs(t, schema, "n.Node", payload)
	require.Len(t, got.Issues, 1)
	assert.Contains(t, got.Issues[0].Detail, "do not parse as n.Node")
}

// anyOf packs a message of type name into a google.protobuf.Any.
func anyOf(name string, message []byte) []byte {
	return join(bytesField(1, []byte("type.googleapis.com/"+name)), bytesField(2, message))
}

func TestSchema_DecodeUnwrapsNestedAnyWithinBounds(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"all.proto": decodeProto})
	nested := func(levels int) []byte {
		body := anyOf("demo.Inner", bytesField(1, []byte("x")))
		for range levels - 1 {
			body = anyOf("google.protobuf.Any", body)
		}
		return bytesField(20, body)
	}

	within := decodeAs(t, schema, "demo.All", nested(32))
	assert.True(t, within.Complete(), "%+v", within.Issues)
	assert.Contains(t, string(within.JSON), `{"@type":"type.googleapis.com/demo.Inner","name":"x","n":"0"}`)

	deeper := decodeAs(t, schema, "demo.All", nested(33))
	require.NoError(t, deeper.Err)
	assert.True(t, json.Valid(deeper.JSON))
	assert.Contains(t, string(deeper.JSON), `{"@type":"type.googleapis.com/demo.Inner","value":"CgF4"}`)
	assert.Equal(t, []entities.DecodeIssue{{
		Kind: entities.IssueUnresolvedAny, Path: "body", Size: 3,
		Detail: "this google.protobuf.Any is 32 others deep, so its 3 bytes are shown as base64",
	}}, deeper.Issues)
}

func unmarshalFields(t *testing.T, data []byte) map[string]json.RawMessage {
	t.Helper()
	var fields map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(data, &fields))
	return fields
}
