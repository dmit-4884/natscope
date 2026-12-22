// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protoutils

import (
	"fmt"
	"math"
	"unicode"
	"unicode/utf8"

	"github.com/dmit-4884/natscope/internal/entities"

	"google.golang.org/protobuf/encoding/protowire"
)

const (
	maxWireDepth = 32

	// wireFieldCost is about what a field takes in an answer besides its bytes.
	wireFieldCost = 128

	// maxWireExtra is what the fields of an answer may take beyond the bytes and the text of the payload itself.
	maxWireExtra = 16 << 20
)

// DecodeWire reads a protobuf payload without a schema; valid counts the bytes that form whole fields. A nested message
// repeats the bytes of its field, and a field can be two bytes long, so the size of the answer is limited: a nested
// message past the limit stays bytes, and fields past it end the read with an error.
func DecodeWire(data []byte) (fields []*entities.WireField, valid int, err error) {
	d := wireDecoder{budget: 2*len(data) + maxWireExtra}
	return d.fields(data, 0, 0)
}

// topWireFields reads the fields of a payload without looking into them; ok tells that they make up all of it.
func topWireFields(data []byte) (fields []*entities.WireField, ok bool) {
	d := wireDecoder{budget: math.MaxInt}
	fields, _, err := d.fields(data, 0, maxWireDepth)
	return fields, err == nil
}

// wireDecoder reads fields until the answer has used up budget, in bytes.
type wireDecoder struct {
	budget int
}

func (d *wireDecoder) fields(data []byte, base, depth int) ([]*entities.WireField, int, error) {
	var fields []*entities.WireField
	offset := 0
	for offset < len(data) {
		if d.budget <= 0 {
			return fields, offset, fmt.Errorf("the payload has too many fields to show: the ones from byte %d on are left out", base+offset)
		}
		f, err := d.field(data[offset:], base+offset, depth)
		if err != nil {
			return fields, offset, err
		}
		fields = append(fields, f)
		offset += f.Length
	}
	return fields, offset, nil
}

func (d *wireDecoder) field(data []byte, offset, depth int) (*entities.WireField, error) {
	num, typ, tagLen := protowire.ConsumeTag(data)
	if tagLen < 0 {
		return nil, fmt.Errorf("bad field tag at byte %d: %w", offset, protowire.ParseError(tagLen))
	}
	d.budget -= wireFieldCost
	f := &entities.WireField{Number: int32(num), Offset: offset} //nolint:gosec // ConsumeTag caps numbers below 2^29
	rest := data[tagLen:]
	var n int
	switch typ {
	case protowire.VarintType:
		f.WireType = entities.WireVarint
		f.Varint, n = protowire.ConsumeVarint(rest)
	case protowire.Fixed32Type:
		var v uint32
		v, n = protowire.ConsumeFixed32(rest)
		f.WireType, f.Fixed = entities.WireFixed32, uint64(v)
	case protowire.Fixed64Type:
		f.WireType = entities.WireFixed64
		f.Fixed, n = protowire.ConsumeFixed64(rest)
	case protowire.BytesType:
		var v []byte
		v, n = protowire.ConsumeBytes(rest)
		f.WireType = entities.WireBytes
		if n >= 0 {
			d.describeBytes(f, v, offset+n-len(v)+tagLen, depth)
		}
	case protowire.StartGroupType:
		var v []byte
		v, n = protowire.ConsumeGroup(num, rest)
		f.WireType = entities.WireGroup
		if n >= 0 && depth < maxWireDepth {
			f.Message = d.nested(v, offset+tagLen, depth)
		}
	default:
		return nil, fmt.Errorf("unsupported wire type %d at byte %d", typ, offset)
	}
	if n < 0 {
		return nil, fmt.Errorf("field %d at byte %d: %w", num, offset, protowire.ParseError(n))
	}
	f.Length = tagLen + n
	return f, nil
}

// describeBytes sets the bytes of a field, their text when printable, and the message they hold when they parse as one.
func (d *wireDecoder) describeBytes(f *entities.WireField, v []byte, offset, depth int) {
	f.Bytes = v
	d.budget -= len(v)
	if utf8.Valid(v) && printable(string(v)) {
		f.Text = string(v)
		d.budget -= len(v)
	}
	if len(v) > 0 && depth < maxWireDepth {
		f.Message = d.nested(v, offset, depth)
	}
}

// nested reads the fields of a message inside a field; nil when v is not a whole message or too long to show.
func (d *wireDecoder) nested(v []byte, offset, depth int) []*entities.WireField {
	before := d.budget
	fields, _, err := d.fields(v, offset, depth+1)
	if err != nil {
		d.budget = before
		return nil
	}
	return fields
}

func printable(s string) bool {
	for _, r := range s {
		if !unicode.IsPrint(r) && !unicode.IsSpace(r) {
			return false
		}
	}
	return true
}
