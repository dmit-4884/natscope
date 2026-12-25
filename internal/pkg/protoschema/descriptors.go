// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package protoschema

import (
	"bytes"
	"slices"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/descriptorpb"
)

// SchemaInput is the descriptor set of one proto source revision.
type SchemaInput struct {
	SourceID string
	Revision string
	Bytes    []byte
	// OwnFiles are the files of the source itself; the others came along as imports.
	OwnFiles []string
}

type owner struct {
	ref   entities.SchemaRef
	shape []byte
	own   bool
	types []namedShape
}

type namedShape struct {
	name  string
	shape []byte
}

var conflictReasons = map[entities.ConflictKind]string{
	entities.ConflictFileContent:    "the file has different content in two sources",
	entities.ConflictSameFile:       "two sources hold the same file",
	entities.ConflictSameShape:      "two sources define the type identically",
	entities.ConflictDifferentShape: "two sources define the type differently",
}

// FindConflicts reports what the inputs hold twice: one file path, or one type name in two files. Only definitions count:
// comments, the options of a file and what the compiler that built a descriptor set adds to it are no difference. A file
// both sources merely import is no news either.
func FindConflicts(inputs []SchemaInput) entities.SchemaConflicts {
	var out entities.SchemaConflicts
	files := make(map[string]owner)
	types := make(map[string]owner)

	for _, in := range inputs {
		fds := &descriptorpb.FileDescriptorSet{}
		if len(in.Bytes) == 0 || (proto.UnmarshalOptions{DiscardUnknown: true}).Unmarshal(in.Bytes, fds) != nil {
			continue
		}
		for _, file := range fds.File {
			name := file.GetName()
			ref := entities.SchemaRef{SourceID: in.SourceID, Revision: in.Revision, File: name}
			current := owner{ref: ref, own: slices.Contains(in.OwnFiles, name), types: topLevelTypes(file)}

			if first, ok := files[name]; ok {
				switch same := slices.EqualFunc(first.types, current.types, equalShapes); {
				case strings.HasPrefix(name, "google/"):
				case !same:
					out = append(out, newConflict(entities.ConflictFileContent, name, first.ref, ref))
				case first.own && current.own:
					out = append(out, newConflict(entities.ConflictSameFile, name, first.ref, ref))
				}
				continue
			}
			files[name] = current

			for _, t := range current.types {
				first, ok := types[t.name]
				if !ok {
					types[t.name] = owner{ref: ref, shape: t.shape}
					continue
				}
				kind := entities.ConflictDifferentShape
				if bytes.Equal(first.shape, t.shape) {
					kind = entities.ConflictSameShape
				}
				out = append(out, newConflict(kind, t.name, first.ref, ref))
			}
		}
	}
	return out
}

func newConflict(kind entities.ConflictKind, symbol string, first, second entities.SchemaRef) *entities.SchemaConflict {
	severity := entities.SeverityError
	if kind == entities.ConflictSameShape || kind == entities.ConflictSameFile {
		severity = entities.SeverityInfo
	}
	return &entities.SchemaConflict{
		Kind:     kind,
		Severity: severity,
		Symbol:   symbol,
		First:    first,
		Second:   second,
		Reason:   conflictReasons[kind],
	}
}

func equalShapes(a, b namedShape) bool {
	return a.name == b.name && bytes.Equal(a.shape, b.shape)
}

func topLevelTypes(file *descriptorpb.FileDescriptorProto) []namedShape {
	pkg := file.GetPackage()
	// The same fields encode differently under another syntax, edition or default features.
	dialect := append([]byte(strings.TrimPrefix(file.GetSyntax(), "proto2")+file.GetEdition().String()), shapeOf(file.GetOptions().GetFeatures())...)
	shaped := func(name string, m proto.Message) namedShape {
		return namedShape{qualifiedName(pkg, name), slices.Concat(dialect, shapeOf(m))}
	}
	out := make([]namedShape, 0, len(file.GetMessageType())+len(file.GetEnumType())+len(file.GetService()))
	for _, m := range file.GetMessageType() {
		dropDefaultJSONNames(m)
		out = append(out, shaped(m.GetName(), m))
	}
	for _, e := range file.GetEnumType() {
		out = append(out, shaped(e.GetName(), e))
	}
	for _, s := range file.GetService() {
		out = append(out, shaped(s.GetName(), s))
	}
	return out
}

// dropDefaultJSONNames drops the JSON names a field has anyway: protoc and buf write them out, protocompile does not.
func dropDefaultJSONNames(m *descriptorpb.DescriptorProto) {
	for _, f := range slices.Concat(m.GetField(), m.GetExtension()) {
		if f.GetJsonName() == defaultJSONName(f.GetName()) {
			f.JsonName = nil
		}
	}
	for _, nested := range m.GetNestedType() {
		dropDefaultJSONNames(nested)
	}
}

// defaultJSONName is the lowerCamelCase of a field name by the rule of protoc.
func defaultJSONName(name string) string {
	out := make([]byte, 0, len(name))
	upper := false
	for _, c := range []byte(name) {
		if c == '_' {
			upper = true
			continue
		}
		if upper && c >= 'a' && c <= 'z' {
			c -= 'a' - 'A'
		}
		upper = false
		out = append(out, c)
	}
	return string(out)
}

func shapeOf(m proto.Message) []byte {
	b, _ := proto.MarshalOptions{Deterministic: true}.Marshal(m) //nolint:errcheck // descriptors always marshal
	return b
}

func qualifiedName(pkg, name string) string {
	if pkg == "" {
		return name
	}
	return pkg + "." + name
}
