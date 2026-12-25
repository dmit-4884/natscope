// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protoschema

import (
	"cmp"
	"encoding/base64"
	"encoding/json/jsontext"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"

	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
)

// ParseJSON parses JSON into m; unknown fields and enum names are errors.
func (s *Schema) ParseJSON(data []byte, m proto.Message) error {
	return protojson.UnmarshalOptions{Resolver: s.Types}.Unmarshal(data, m)
}

// EncodeBinary encodes m deterministically.
func EncodeBinary(m proto.Message) ([]byte, error) {
	return proto.MarshalOptions{Deterministic: true}.Marshal(m)
}

const (
	wktPackage  = "google.protobuf"
	valueType   = "google.protobuf.Value"
	nullValue   = "google.protobuf.NullValue"
	anyTypeURL  = protowire.Number(1)
	anyValue    = protowire.Number(2)
	onlyField   = protowire.Number(1)
	typeURLName = "@type"

	floatBits  = 32
	doubleBits = 64

	// maxAnyDepth bounds google.protobuf.Any inside google.protobuf.Any: each level reads the bytes of all below it again.
	maxAnyDepth = 32
)

// jsonWriter writes messages the way protojson does with proto field names and default values, with two differences: a
// value protojson refuses is written as its plain fields and reported, and an unset field is left out where a null would
// set it when the JSON is read back.
type jsonWriter struct {
	reader
	out      []byte
	anyDepth int
}

// message writes m; typeURL is set for a message inside a google.protobuf.Any.
func (w *jsonWriter) message(m protoreflect.Message, typeURL string) {
	declared := w.unknown(m)
	if write := w.wellKnown(m); write != nil {
		if typeURL == "" {
			write()
			return
		}
		w.out = append(w.out, '{')
		w.typeURL(typeURL)
		w.out = append(w.out, `,"value":`...)
		write()
		w.out = append(w.out, '}')
		return
	}
	w.out = append(w.out, '{')
	if typeURL != "" {
		w.typeURL(typeURL)
	}
	w.fields(m, declared)
	w.out = append(w.out, '}')
}

func (w *jsonWriter) typeURL(url string) {
	w.name(typeURLName)
	w.string(url)
}

// wellKnown returns the writer of a type with a JSON form of its own, nil for any other type.
func (w *jsonWriter) wellKnown(m protoreflect.Message) func() {
	name := m.Descriptor().FullName()
	if name.Parent() != wktPackage {
		return nil
	}
	only := func() {
		fd := m.Descriptor().Fields().ByNumber(onlyField)
		w.value(fd, m.Get(fd))
	}
	switch name.Name() {
	case "Any":
		return func() { w.any(m) }
	case "Timestamp", "Duration", "FieldMask":
		return func() { w.formatted(m) }
	case "Value":
		return func() { w.dynamicValue(m) }
	case "Empty":
		return func() { w.out = append(w.out, "{}"...) }
	case "Struct", "ListValue", "BoolValue", "Int32Value", "Int64Value", "UInt32Value", "UInt64Value",
		"FloatValue", "DoubleValue", "StringValue", "BytesValue":
		return only
	default:
		return nil
	}
}

// formatted writes a type whose JSON form is a string, or its plain fields when the value has no such form.
func (w *jsonWriter) formatted(m protoreflect.Message) {
	text, err := protojson.Marshal(m.Interface())
	if err == nil {
		w.out = append(w.out, text...)
		return
	}
	// protojson mixes no-break spaces into its errors.
	reason := strings.TrimPrefix(strings.ReplaceAll(err.Error(), "\u00a0", " "), "proto: ")
	reason = strings.TrimLeft(strings.TrimPrefix(reason, string(m.Descriptor().FullName())), ":. ")
	w.invalidf(0, "not a valid %s, so its plain fields are shown: %s", m.Descriptor().FullName(), reason)
	w.out = append(w.out, '{')
	w.fields(m, nil)
	w.out = append(w.out, '}')
}

func (w *jsonWriter) any(m protoreflect.Message) {
	fields := m.Descriptor().Fields()
	url := m.Get(fields.ByNumber(anyTypeURL)).String()
	value := m.Get(fields.ByNumber(anyValue)).Bytes()
	if url == "" && len(value) == 0 {
		w.out = append(w.out, "{}"...)
		return
	}
	var why string
	mt, err := w.schema.Types.FindMessageByURL(url)
	switch {
	case err != nil:
		why = "the type " + strconv.Quote(url) + " is not in the schemas"
	case w.anyDepth == maxAnyDepth:
		why = "this google.protobuf.Any is " + strconv.Itoa(maxAnyDepth) + " others deep"
	}
	if why != "" {
		w.report(entities.IssueUnresolvedAny, func(i *entities.DecodeIssue) {
			i.Size = len(value)
			i.Detail = why + ", so its " + strconv.Itoa(len(value)) + " bytes are shown as base64"
		})
		w.out = append(w.out, '{')
		w.typeURL(url)
		w.name("value")
		w.bytes(value)
		w.out = append(w.out, '}')
		return
	}
	w.anyDepth++
	w.message(w.read(mt.New(), value, 0), url)
	w.anyDepth--
}

func (w *jsonWriter) dynamicValue(m protoreflect.Message) {
	fd := m.WhichOneof(m.Descriptor().Oneofs().Get(0))
	if fd == nil {
		w.invalidf(0, "%s holds no value", valueType)
		w.out = append(w.out, "null"...)
		return
	}
	v := m.Get(fd)
	if fd.Kind() == protoreflect.DoubleKind && (math.IsNaN(v.Float()) || math.IsInf(v.Float(), 0)) {
		w.invalidf(0, "%s cannot hold the number %v", valueType, v.Float())
	}
	w.singular(fd, v)
}

// fields writes the fields of m in the order of the schema, then its extensions. The fields in unread came with bytes
// that do not fit them, so they are null rather than their default value.
func (w *jsonWriter) fields(m protoreflect.Message, unread []protowire.Number) {
	fields := m.Descriptor().Fields()
	for i := range fields.Len() {
		fd := fields.Get(i)
		if m.Has(fd) {
			w.field(fd, m.Get(fd))
			continue
		}
		if fd.Cardinality() == protoreflect.Required {
			w.enter(pathStep{name: fd.TextName()})
			w.invalidf(0, "the required field is missing")
			w.leave()
		}
		switch {
		case fd.ContainingOneof() != nil || nullSets(fd):
		case fd.HasPresence() || slices.Contains(unread, fd.Number()):
			w.name(fd.TextName())
			w.out = append(w.out, "null"...)
		default:
			w.field(fd, m.Get(fd))
		}
	}
	if m.Descriptor().ExtensionRanges().Len() == 0 {
		return
	}
	var extensions []protoreflect.FieldDescriptor
	m.Range(func(fd protoreflect.FieldDescriptor, _ protoreflect.Value) bool {
		if fd.IsExtension() {
			extensions = append(extensions, fd)
		}
		return true
	})
	slices.SortFunc(extensions, func(a, b protoreflect.FieldDescriptor) int { return cmp.Compare(a.FullName(), b.FullName()) })
	for _, fd := range extensions {
		w.field(fd, m.Get(fd))
	}
}

// nullSets reports whether JSON null is a value of the field rather than its absence.
func nullSets(fd protoreflect.FieldDescriptor) bool {
	if fd.IsList() || fd.IsMap() {
		return false
	}
	return (fd.Message() != nil && fd.Message().FullName() == valueType) ||
		(fd.HasPresence() && fd.Enum() != nil && fd.Enum().FullName() == nullValue)
}

func (w *jsonWriter) field(fd protoreflect.FieldDescriptor, v protoreflect.Value) {
	name := fd.TextName()
	w.name(name)
	w.enter(pathStep{name: name})
	w.value(fd, v)
	w.leave()
}

func (w *jsonWriter) value(fd protoreflect.FieldDescriptor, v protoreflect.Value) {
	switch {
	case fd.IsMap():
		w.mapping(fd, v.Map())
	case fd.IsList():
		w.out = append(w.out, '[')
		for i := range v.List().Len() {
			w.comma()
			w.enter(pathStep{index: i})
			w.singular(fd, v.List().Get(i))
			w.leave()
		}
		w.out = append(w.out, ']')
	default:
		w.singular(fd, v)
	}
}

func (w *jsonWriter) mapping(fd protoreflect.FieldDescriptor, m protoreflect.Map) {
	keys := make([]protoreflect.MapKey, 0, m.Len())
	m.Range(func(k protoreflect.MapKey, _ protoreflect.Value) bool {
		keys = append(keys, k)
		return true
	})
	slices.SortFunc(keys, compareKeys)
	w.out = append(w.out, '{')
	for _, k := range keys {
		w.enter(pathStep{name: "[" + k.String() + "]"})
		w.name(k.String())
		w.singular(fd.MapValue(), m.Get(k))
		w.leave()
	}
	w.out = append(w.out, '}')
}

func compareKeys(a, b protoreflect.MapKey) int {
	switch a.Interface().(type) {
	case int32, int64:
		return cmp.Compare(a.Int(), b.Int())
	case uint32, uint64:
		return cmp.Compare(a.Uint(), b.Uint())
	default:
		return cmp.Compare(a.String(), b.String())
	}
}

func (w *jsonWriter) singular(fd protoreflect.FieldDescriptor, v protoreflect.Value) {
	switch fd.Kind() {
	case protoreflect.BoolKind:
		w.out = strconv.AppendBool(w.out, v.Bool())
	case protoreflect.StringKind:
		w.string(v.String())
	case protoreflect.Int32Kind, protoreflect.Sint32Kind, protoreflect.Sfixed32Kind:
		w.out = strconv.AppendInt(w.out, v.Int(), 10)
	case protoreflect.Uint32Kind, protoreflect.Fixed32Kind:
		w.out = strconv.AppendUint(w.out, v.Uint(), 10)
	case protoreflect.Int64Kind, protoreflect.Sint64Kind, protoreflect.Sfixed64Kind:
		w.out = append(strconv.AppendInt(append(w.out, '"'), v.Int(), 10), '"')
	case protoreflect.Uint64Kind, protoreflect.Fixed64Kind:
		w.out = append(strconv.AppendUint(append(w.out, '"'), v.Uint(), 10), '"')
	case protoreflect.FloatKind:
		w.float(v.Float(), floatBits)
	case protoreflect.DoubleKind:
		w.float(v.Float(), doubleBits)
	case protoreflect.BytesKind:
		w.bytes(v.Bytes())
	case protoreflect.EnumKind:
		w.enum(fd.Enum(), v.Enum())
	default:
		w.message(v.Message(), "")
	}
}

func (w *jsonWriter) enum(ed protoreflect.EnumDescriptor, n protoreflect.EnumNumber) {
	switch value := ed.Values().ByNumber(n); {
	case ed.FullName() == nullValue:
		w.out = append(w.out, "null"...)
	case value == nil:
		w.out = strconv.AppendInt(w.out, int64(n), 10)
	default:
		w.string(string(value.Name()))
	}
}

func (w *jsonWriter) float(f float64, bits int) {
	switch {
	case math.IsNaN(f):
		w.out = append(w.out, `"NaN"`...)
	case math.IsInf(f, 1):
		w.out = append(w.out, `"Infinity"`...)
	case math.IsInf(f, -1):
		w.out = append(w.out, `"-Infinity"`...)
	default:
		// The same limits as JavaScript, so the browser prints the number back unchanged.
		format := byte('f')
		if abs := math.Abs(f); abs != 0 && (abs < 1e-6 || abs >= 1e21) {
			format = 'e'
		}
		w.out = strconv.AppendFloat(w.out, f, format, -1, bits)
	}
}

func (w *jsonWriter) bytes(b []byte) {
	w.out = append(w.out, '"')
	w.out = base64.StdEncoding.AppendEncode(w.out, b)
	w.out = append(w.out, '"')
}

func (w *jsonWriter) string(s string) {
	out, err := jsontext.AppendQuote(w.out, s)
	if err != nil {
		w.invalidf(len(s), "the text is not valid UTF-8: the bytes that do not read are shown as \uFFFD")
	}
	w.out = out
}

// name writes the name of the next member of an object.
func (w *jsonWriter) name(name string) {
	w.comma()
	w.string(name)
	w.out = append(w.out, ':')
}

// comma separates the next element from the one before it.
func (w *jsonWriter) comma() {
	if last := w.out[len(w.out)-1]; last != '{' && last != '[' {
		w.out = append(w.out, ',')
	}
}
