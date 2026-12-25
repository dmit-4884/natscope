// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protoschema

import (
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"

	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

// maxRepairDepth bounds how deep a message is searched for the value that does not parse: each level reads its bytes again.
const maxRepairDepth = 32

var wireTypes = map[protowire.Type]entities.WireType{
	protowire.VarintType:     entities.WireVarint,
	protowire.Fixed64Type:    entities.WireFixed64,
	protowire.BytesType:      entities.WireBytes,
	protowire.StartGroupType: entities.WireGroup,
	protowire.Fixed32Type:    entities.WireFixed32,
}

// Decoded is a payload read as a message type.
type Decoded struct {
	// JSON holds proto field names and default values; a value that could not be read is left out or null.
	JSON json.RawMessage
	// ValidBytes is where the payload stops being whole fields, with the reason in Err.
	ValidBytes int
	Err        error
	// Declared reports that the payload holds a field of the type.
	Declared bool
	// Issues are the first entities.MaxDecodeIssues of IssueCount.
	Issues     []entities.DecodeIssue
	IssueCount int
}

// Complete reports whether JSON tells everything the payload holds.
func (d *Decoded) Complete() bool {
	return d.Err == nil && d.IssueCount == 0
}

// Decode reads data as a message of type md. It never fails as a whole: a value that does not read becomes an issue, and
// the fields around it are still there.
func (s *Schema) Decode(md protoreflect.MessageDescriptor, data []byte) *Decoded {
	fields, valid, err := topFields(data)
	out := &Decoded{ValidBytes: valid, Err: err}
	for _, f := range fields {
		if s.field(md, f.number) != nil {
			out.Declared = true
			break
		}
	}

	w := &jsonWriter{reader: reader{schema: s}}
	w.message(w.read(dynamicpb.NewMessage(md), data[:valid], 0), "")
	out.JSON, out.Issues, out.IssueCount = w.out, w.issues, w.issueCount
	return out
}

// ParseBinary parses wire bytes into m, all of them or none.
func (s *Schema) ParseBinary(data []byte, m proto.Message) error {
	return proto.UnmarshalOptions{Resolver: s.Types}.Unmarshal(data, m)
}

// field finds a declared field or an extension by number; nil when the schema has neither.
func (s *Schema) field(md protoreflect.MessageDescriptor, number protowire.Number) protoreflect.FieldDescriptor {
	if fd := md.Fields().ByNumber(number); fd != nil {
		return fd
	}
	if xt, err := s.Types.FindExtensionByNumber(md.FullName(), number); err == nil {
		return xt.TypeDescriptor()
	}
	return nil
}

type wireTag struct {
	number protowire.Number
	typ    protowire.Type
}

// topFields lists the numbers and wire types of the fields of a payload, each once and sorted, without looking into them;
// valid counts the bytes the fields take, and err says why the rest is not a field.
func topFields(data []byte) (fields []wireTag, valid int, err error) {
	seen := make(map[wireTag]struct{})
	var last wireTag
	for valid < len(data) {
		number, typ, n := protowire.ConsumeField(data[valid:])
		if n < 0 {
			err = protowire.ParseError(n)
			break
		}
		if tag := (wireTag{number, typ}); tag != last {
			seen[tag], last = struct{}{}, tag
		}
		valid += n
	}
	fields = slices.SortedFunc(maps.Keys(seen), func(a, b wireTag) int {
		return cmp.Or(cmp.Compare(a.number, b.number), cmp.Compare(a.typ, b.typ))
	})
	return fields, valid, err
}

// reader fills messages from their bytes and keeps the issues met on the way.
type reader struct {
	schema     *Schema
	path       []pathStep
	issues     []entities.DecodeIssue
	issueCount int
}

// pathStep is a field name, or the index in a list when the name is empty.
type pathStep struct {
	name  string
	index int
}

func (r *reader) enter(step pathStep) { r.path = append(r.path, step) }

func (r *reader) leave() { r.path = r.path[:len(r.path)-1] }

func (r *reader) pathString() string {
	var b []byte
	for _, step := range r.path {
		switch {
		case step.name == "":
			b = fmt.Appendf(b, "[%d]", step.index)
		case len(b) > 0 && step.name[0] != '[':
			b = append(append(b, '.'), step.name...)
		default:
			b = append(b, step.name...)
		}
	}
	// A map key can be any bytes, and the path goes into answers that must be UTF-8.
	return strings.ToValidUTF8(string(b), "\uFFFD")
}

// report adds an issue at the current path, which fill completes.
func (r *reader) report(kind entities.DecodeIssueKind, fill func(*entities.DecodeIssue)) {
	r.issueCount++
	if len(r.issues) >= entities.MaxDecodeIssues {
		return
	}
	issue := entities.DecodeIssue{Kind: kind, Path: r.pathString()}
	fill(&issue)
	r.issues = append(r.issues, issue)
}

func (r *reader) invalidf(size int, format string, args ...any) {
	r.report(entities.IssueInvalidValue, func(i *entities.DecodeIssue) {
		i.Size, i.Detail = size, fmt.Sprintf(format, args...)
	})
}

func (r *reader) unmarshal(data []byte, m protoreflect.Message) error {
	return proto.UnmarshalOptions{Merge: true, AllowPartial: true, Resolver: r.schema.Types}.Unmarshal(data, m.Interface())
}

// read fills the empty message m from data and returns it.
func (r *reader) read(m protoreflect.Message, data []byte, depth int) protoreflect.Message {
	if r.unmarshal(data, m) == nil {
		return m
	}
	m = m.New()
	r.repair(m, data, depth)
	return m
}

// repair reads data field by field into m, because one value in it fails the message as a whole.
func (r *reader) repair(m protoreflect.Message, data []byte, depth int) {
	for len(data) > 0 {
		number, typ, n := protowire.ConsumeField(data)
		if n < 0 {
			r.invalidf(len(data), "its last %d bytes are not a protobuf field: %v", len(data), protowire.ParseError(n))
			return
		}
		field := data[:n]
		data = data[n:]
		// A failed read can leave half of a value behind, so it is tried on a message of its own first.
		if r.unmarshal(field, m.New()) == nil && r.unmarshal(field, m) == nil {
			continue
		}
		fd := r.schema.field(m.Descriptor(), number)
		if fd == nil {
			continue
		}
		_, _, tag := protowire.ConsumeTag(field)
		body := field[tag:]
		if typ == protowire.BytesType {
			body, _ = protowire.ConsumeBytes(body)
		} else {
			body, _ = protowire.ConsumeGroup(number, body)
		}
		r.enter(pathStep{name: fd.TextName()})
		r.repairField(m, fd, body, depth)
		r.leave()
	}
}

func (r *reader) repairField(m protoreflect.Message, fd protoreflect.FieldDescriptor, body []byte, depth int) {
	switch {
	case fd.Message() != nil && depth >= maxRepairDepth:
		r.invalidf(len(body), "its %d bytes do not parse as %s", len(body), fd.Message().FullName())
	case fd.IsMap():
		entry := dynamicpb.NewMessage(fd.Message())
		r.repair(entry, body, depth+1)
		values := m.Mutable(fd).Map()
		value := values.NewValue()
		if entry.Has(fd.MapValue()) {
			value = entry.Get(fd.MapValue())
		}
		values.Set(entry.Get(fd.MapKey()).MapKey(), value)
	case fd.Message() != nil && fd.IsList():
		list := m.Mutable(fd).List()
		r.enter(pathStep{index: list.Len()})
		r.repair(list.AppendMutable().Message(), body, depth+1)
		r.leave()
	case fd.Message() != nil:
		r.repair(m.Mutable(fd).Message(), body, depth+1)
	case fd.Kind() == protoreflect.StringKind && fd.IsList():
		m.Mutable(fd).List().Append(protoreflect.ValueOfString(string(body)))
	case fd.Kind() == protoreflect.StringKind:
		// The writer reports text that is not UTF-8, wherever it comes from.
		m.Set(fd, protoreflect.ValueOfString(string(body)))
	default:
		r.invalidf(len(body), "its %d bytes do not parse as a packed list of %s", len(body), fd.Kind())
	}
}

// unknown reports the bytes of m that its type did not take, and returns the declared fields among them.
func (r *reader) unknown(m protoreflect.Message) (declared []protowire.Number) {
	for raw := m.GetUnknown(); len(raw) > 0; {
		number, typ, n := protowire.ConsumeField(raw)
		if n < 0 {
			return declared
		}
		raw = raw[n:]
		fill := func(i *entities.DecodeIssue) {
			i.Number, i.WireType, i.Size = int32(number), wireTypes[typ], n //nolint:gosec // field numbers fit int32
		}
		fd := r.schema.field(m.Descriptor(), number)
		if fd == nil {
			r.report(entities.IssueUnknownField, fill)
			continue
		}
		declared = append(declared, number)
		r.enter(pathStep{name: fd.TextName()})
		r.report(entities.IssueWrongType, func(i *entities.DecodeIssue) {
			fill(i)
			i.Detail = fmt.Sprintf("field %d is written as %s, which does not fit %s of the schema", number, i.WireType, typeName(fd))
		})
		r.leave()
	}
	return declared
}

// typeName is the type of a field as its .proto file writes it.
func typeName(fd protoreflect.FieldDescriptor) string {
	name := fd.Kind().String()
	switch {
	case fd.IsMap():
		return fmt.Sprintf("map<%s, %s>", typeName(fd.MapKey()), typeName(fd.MapValue()))
	case fd.Message() != nil:
		name = string(fd.Message().FullName())
	case fd.Enum() != nil:
		name = string(fd.Enum().FullName())
	}
	if fd.IsList() {
		return "repeated " + name
	}
	return name
}
