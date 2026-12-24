// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package grpchelpers

import (
	"cmp"
	"maps"
	"slices"
	"strings"

	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

	atlasslices "github.com/altessa-s/go-atlas-core/collections/slices"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
	protopb "github.com/dmit-4884/natscope/proto/gen/types/proto"
)

var wireTypes = map[entities.WireType]protopb.WireType{
	entities.WireVarint:  protopb.WireType_WIRE_TYPE_VARINT,
	entities.WireFixed64: protopb.WireType_WIRE_TYPE_FIXED64,
	entities.WireBytes:   protopb.WireType_WIRE_TYPE_BYTES,
	entities.WireGroup:   protopb.WireType_WIRE_TYPE_GROUP,
	entities.WireFixed32: protopb.WireType_WIRE_TYPE_FIXED32,
}

var decodeStatuses = map[entities.DecodeStatus]protopb.DecodeStatus{
	entities.DecodeComplete: protopb.DecodeStatus_DECODE_STATUS_COMPLETE,
	entities.DecodePartial:  protopb.DecodeStatus_DECODE_STATUS_PARTIAL,
	entities.DecodeMismatch: protopb.DecodeStatus_DECODE_STATUS_MISMATCH,
	entities.DecodeFailed:   protopb.DecodeStatus_DECODE_STATUS_FAILED,
}

var decodeIssueKinds = map[entities.DecodeIssueKind]protopb.DecodeIssueKind{
	entities.IssueUnknownField:  protopb.DecodeIssueKind_DECODE_ISSUE_KIND_UNKNOWN_FIELD,
	entities.IssueWrongType:     protopb.DecodeIssueKind_DECODE_ISSUE_KIND_WRONG_TYPE,
	entities.IssueInvalidValue:  protopb.DecodeIssueKind_DECODE_ISSUE_KIND_INVALID_VALUE,
	entities.IssueUnresolvedAny: protopb.DecodeIssueKind_DECODE_ISSUE_KIND_UNRESOLVED_ANY,
}

// WireTypeToProto converts a protobuf wire type for the wire.
func WireTypeToProto(t entities.WireType) protopb.WireType {
	return wireTypes[t]
}

// DecodeResultToProto converts a decode result for the wire; nil stays nil.
func DecodeResultToProto(r *entities.DecodeResult) *protopb.DecodeResult {
	if r == nil {
		return nil
	}
	return &protopb.DecodeResult{
		Status:      decodeStatuses[r.Status],
		Data:        string(r.Decoded),
		MessageType: r.MessageType,
		SourceId:    r.SourceID,
		Auto:        r.Auto,
		Error:       ptr.WrapNonZero(r.Error),
		ValidBytes:  int32(r.ValidBytes), //nolint:gosec // bounded by the payload size
		Issues: atlasslices.To(r.Issues, func(i entities.DecodeIssue) *protopb.DecodeIssue {
			pb := convert.Convert(i, &protopb.DecodeIssue{}, convert.WithIgnoreFields("Kind", "WireType"))
			pb.Kind, pb.WireType = decodeIssueKinds[i.Kind], wireTypes[i.WireType]
			return pb
		}),
		IssueCount: int32(r.IssueCount), //nolint:gosec // bounded by the payload size
		Framing:    FramingToProto(r.Framing),

		MappingPattern: r.MappingPattern,
	}
}

// MessageHeadersFromProto reads headers off the wire; the values of a name listed twice come together.
func MessageHeadersFromProto(headers []*natspb.MessageHeader) map[string][]string {
	if len(headers) == 0 {
		return nil
	}
	out := make(map[string][]string, len(headers))
	for _, h := range headers {
		out[h.GetName()] = append(out[h.GetName()], h.GetValues()...)
	}
	return out
}

// MessageHeadersToProto converts message headers for the wire. The NATS client keeps them in a map, so their order in the
// message is lost; sorted by name they at least stay in one order.
func MessageHeadersToProto(headers map[string][]string) []*natspb.MessageHeader {
	names := slices.SortedFunc(maps.Keys(headers), func(a, b string) int {
		return cmp.Or(cmp.Compare(strings.ToLower(a), strings.ToLower(b)), cmp.Compare(a, b))
	})
	return atlasslices.To(names, func(name string) *natspb.MessageHeader {
		return &natspb.MessageHeader{Name: name, Values: headers[name]}
	})
}
