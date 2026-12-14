// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package bbstore

import (
	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-convert/codec/unixtime"
)

// Opts are the converter options mapping entity <-> persistence doc: embedded
// structs flatten (BaseEntity to Base), time.Time maps to unix milliseconds.
func Opts() []convert.Option {
	return []convert.Option{
		convert.WithEmbeddedStructs(convert.EmbeddedFillAlways),
		convert.WithCodecs(unixtime.New(unixtime.WithMilliseconds())),
	}
}

// ToEntity converts one persistence doc to a domain entity of type E using Opts.
func ToEntity[E, D any](doc D) *E {
	return convert.Convert(doc, new(E), Opts()...)
}

// ToEntities converts a slice of persistence docs to domain entities of type E
// using Opts.
func ToEntities[E, D any](docs []D) []*E {
	return slices.To(docs, ToEntity[E, D])
}
