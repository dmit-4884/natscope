// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protoutils

import (
	"cmp"
	"math"
	"slices"

	"google.golang.org/protobuf/encoding/protowire"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

const (
	knownBytesWeight  = 80
	coverageWeight    = 10
	maxSetFieldsBonus = 10
)

// Candidate is a message type a payload decodes as; Score runs from 0 to 100.
type Candidate struct {
	Message      protoreflect.MessageDescriptor
	Score        int
	UnknownBytes int
}

// DetectTypes ranks the given message types by how well the payload decodes as each, best first. With declaredOnly it
// skips the types that do not declare every field of the payload.
func (s *Schema) DetectTypes(data []byte, types []string, limit int, declaredOnly bool) []Candidate {
	top, _, err := topFields(data)
	if err != nil || len(top) == 0 {
		return nil
	}
	slices.SortFunc(top, func(a, b wireTag) int { return cmp.Or(cmp.Compare(a.number, b.number), cmp.Compare(a.typ, b.typ)) })
	top = slices.Compact(top)
	var out []Candidate
	for _, name := range types {
		md, ok := s.Messages[name]
		if !ok || md.IsMapEntry() || !fitsWire(md, top, declaredOnly) {
			continue
		}
		msg := dynamicpb.NewMessage(md)
		if s.ParseBinary(data, msg) != nil {
			continue
		}
		if c, ok := score(msg, len(data)); ok {
			out = append(out, c)
		}
	}
	slices.SortStableFunc(out, func(a, b Candidate) int {
		return cmp.Or(cmp.Compare(b.Score, a.Score), cmp.Compare(a.Message.FullName(), b.Message.FullName()))
	})
	return out[:min(len(out), limit)]
}

func fitsWire(md protoreflect.MessageDescriptor, fields []wireTag, declaredOnly bool) bool {
	for _, f := range fields {
		fd := md.Fields().ByNumber(f.number)
		if (fd == nil && declaredOnly) || (fd != nil && !wireTypeFits(fd, f.typ)) {
			return false
		}
	}
	return true
}

func wireTypeFits(fd protoreflect.FieldDescriptor, typ protowire.Type) bool {
	var want protowire.Type
	switch fd.Kind() {
	case protoreflect.StringKind, protoreflect.BytesKind, protoreflect.MessageKind:
		return typ == protowire.BytesType
	case protoreflect.GroupKind:
		return typ == protowire.StartGroupType
	case protoreflect.Fixed32Kind, protoreflect.Sfixed32Kind, protoreflect.FloatKind:
		want = protowire.Fixed32Type
	case protoreflect.Fixed64Kind, protoreflect.Sfixed64Kind, protoreflect.DoubleKind:
		want = protowire.Fixed64Type
	default:
		want = protowire.VarintType
	}
	return typ == want || (fd.IsList() && typ == protowire.BytesType)
}

func score(msg protoreflect.Message, size int) (Candidate, bool) {
	top := 0
	msg.Range(func(protoreflect.FieldDescriptor, protoreflect.Value) bool {
		top++
		return true
	})
	if top == 0 {
		return Candidate{}, false
	}
	set, unknown := measure(msg)
	known := float64(size-unknown) / float64(size)
	coverage := float64(top) / float64(msg.Descriptor().Fields().Len())
	points := known*knownBytesWeight + coverage*coverageWeight + float64(min(set, maxSetFieldsBonus))
	return Candidate{Score: int(math.Round(points)), UnknownBytes: unknown, Message: msg.Descriptor()}, true
}

// measure counts the set fields of a message, the ones in singular nested messages included, and the bytes its schema
// does not declare anywhere in it.
func measure(m protoreflect.Message) (set, unknown int) {
	unknown = len(m.GetUnknown())
	add := func(nested protoreflect.Message) int {
		s, u := measure(nested)
		unknown += u
		return s
	}
	m.Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		set++
		switch {
		case fd.IsMap():
			if fd.MapValue().Message() != nil {
				v.Map().Range(func(_ protoreflect.MapKey, value protoreflect.Value) bool {
					add(value.Message())
					return true
				})
			}
		case fd.Message() == nil:
		case fd.IsList():
			for i := range v.List().Len() {
				add(v.List().Get(i).Message())
			}
		default:
			set += add(v.Message())
		}
		return true
	})
	return set, unknown
}
