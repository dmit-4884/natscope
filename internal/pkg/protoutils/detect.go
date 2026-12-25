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

// Reading a payload as every type of large schemas takes long, so a large one is tried by a part of it, and dense ones by
// as many types as stay within maxDetectValues.
const (
	detectSampleBytes = 128 << 10
	maxDetectValues   = 4_000_000

	// valueBytes is how many bytes cost about as much to copy as one value costs to build.
	valueBytes = 256
)

// Detection looks for the type of one payload among those of any number of schemas.
type Detection struct {
	data   []byte
	fields []wireTag
	sample []byte
	values int
	// CutShort reports that the payload was too large to try every type.
	CutShort bool
}

// NewDetection prepares the search for the type of data.
func NewDetection(data []byte) *Detection {
	d := &Detection{data: data, sample: data}
	fields, _, err := topFields(data)
	if err != nil {
		return d
	}
	d.fields = fields
	if len(data) > detectSampleBytes {
		d.sample = sampleFields(data)
	}
	return d
}

// sampleFields returns the first fields of a message and, of the others, the first of each number and wire type.
func sampleFields(data []byte) []byte {
	var sample []byte
	seen := make(map[wireTag]bool)
	for offset := 0; offset < len(data); {
		number, typ, n := protowire.ConsumeField(data[offset:])
		tag := wireTag{number, typ}
		if offset < detectSampleBytes || !seen[tag] {
			sample = append(sample, data[offset:offset+n]...)
		}
		seen[tag] = true
		offset += n
	}
	return sample
}

// Types ranks the given types of schema by how well the payload decodes as each, best first. With declaredOnly it skips
// the types that do not declare every field of the payload.
func (d *Detection) Types(schema *Schema, types []string, limit int, declaredOnly bool) []Candidate {
	if len(d.fields) == 0 {
		return nil
	}
	var fitting []protoreflect.MessageDescriptor
	for _, name := range types {
		if md, ok := schema.Messages[name]; ok && !md.IsMapEntry() && fitsWire(md, d.fields, declaredOnly) {
			fitting = append(fitting, md)
		}
	}
	// The likeliest types go first, in case the payload is too large for all of them.
	slices.SortStableFunc(fitting, func(a, b protoreflect.MessageDescriptor) int {
		return cmp.Or(cmp.Compare(d.declared(b), d.declared(a)), cmp.Compare(a.Fields().Len(), b.Fields().Len()))
	})

	var out []Candidate
	for _, md := range fitting {
		if d.values > maxDetectValues {
			d.CutShort = true
			break
		}
		if c, ok := d.try(schema, md, d.sample); ok {
			out = append(out, c)
		}
	}
	SortCandidates(out)
	return out[:min(len(out), limit)]
}

// Whole scores a candidate anew when its score comes from a part of the payload; false when the whole does not decode as
// its type.
func (d *Detection) Whole(schema *Schema, c Candidate) (Candidate, bool) {
	if len(d.sample) == len(d.data) {
		return c, true
	}
	return d.try(schema, c.Message, d.data)
}

// SortCandidates puts the best candidate first.
func SortCandidates(candidates []Candidate) {
	slices.SortStableFunc(candidates, func(a, b Candidate) int {
		return cmp.Or(cmp.Compare(b.Score, a.Score), cmp.Compare(a.Message.FullName(), b.Message.FullName()))
	})
}

func (d *Detection) try(schema *Schema, md protoreflect.MessageDescriptor, data []byte) (Candidate, bool) {
	msg := dynamicpb.NewMessage(md)
	err := schema.ParseBinary(data, msg)
	m := measure(msg)
	d.values += m.values + len(data)/valueBytes // a payload that breaks at its end costs as much as a whole one
	if err != nil {
		return Candidate{}, false
	}
	return m.score(msg, len(data))
}

// declared counts the fields of the payload that md declares.
func (d *Detection) declared(md protoreflect.MessageDescriptor) int {
	n := 0
	for _, f := range d.fields {
		if md.Fields().ByNumber(f.number) != nil {
			n++
		}
	}
	return n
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

// measured is what a parsed message holds.
type measured struct {
	set     int // the set fields, the ones in singular nested messages included
	unknown int // the bytes the schema does not declare anywhere in the message
	values  int // everything the parser built
}

func (m measured) score(msg protoreflect.Message, size int) (Candidate, bool) {
	top := 0
	msg.Range(func(protoreflect.FieldDescriptor, protoreflect.Value) bool {
		top++
		return true
	})
	if top == 0 {
		return Candidate{}, false
	}
	known := float64(size-m.unknown) / float64(size)
	coverage := float64(top) / float64(msg.Descriptor().Fields().Len())
	points := known*knownBytesWeight + coverage*coverageWeight + float64(min(m.set, maxSetFieldsBonus))
	return Candidate{Score: int(math.Round(points)), UnknownBytes: m.unknown, Message: msg.Descriptor()}, true
}

func measure(msg protoreflect.Message) measured {
	total := measured{unknown: len(msg.GetUnknown()), values: 1}
	add := func(nested protoreflect.Message) int {
		m := measure(nested)
		total.unknown += m.unknown
		total.values += m.values
		return m.set
	}
	msg.Range(func(fd protoreflect.FieldDescriptor, v protoreflect.Value) bool {
		total.set++
		switch {
		case fd.IsMap():
			total.values += v.Map().Len()
			if fd.MapValue().Message() != nil {
				v.Map().Range(func(_ protoreflect.MapKey, value protoreflect.Value) bool {
					add(value.Message())
					return true
				})
			}
		case fd.IsList():
			total.values += v.List().Len()
			if fd.Message() != nil {
				for i := range v.List().Len() {
					add(v.List().Get(i).Message())
				}
			}
		case fd.Message() != nil:
			total.set += add(v.Message())
		default:
			total.values++
		}
		return true
	})
	return total
}
