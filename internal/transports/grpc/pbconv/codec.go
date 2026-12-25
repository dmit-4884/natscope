// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package pbconv converts between the entities and the generated protobuf types.
package pbconv

import (
	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-convert/proto/codec/durpb"
	"github.com/altessa-s/go-convert/proto/codec/tspb"

	"github.com/dmit-4884/natscope/internal/pkg/convcodecs"
)

// ProtoCodecs bridges converter gaps: time.Time<->tspb, time.Duration<->durpb.
// WithIgnoreZero keeps zero values nil per proto3 presence semantics.
// convcodecs.DurationSaturating runs before durpb so Duration overflow saturates.
var ProtoCodecs = convert.WithCodecs(
	tspb.New(tspb.WithIgnoreZero()),
	convcodecs.DurationSaturating,
	durpb.New(durpb.WithIgnoreZero()),
)
