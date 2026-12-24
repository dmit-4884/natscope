// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"encoding/base64"
	"fmt"
	"log/slog"
	"runtime"
	"time"

	"github.com/altessa-s/go-atlas-core/runtime/concurrency"
	"github.com/altessa-s/go-atlas-core/runtime/panics"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"
	"github.com/dmit-4884/natscope/internal/services/proto/registry"
)

// A page of at least decodeParallelFrom messages decodes on several CPUs: decoding is CPU-heavy even for small batches.
const (
	decodeConcurrencyMax = 32
	decodeParallelFrom   = 4
)

// Decode decodes protobuf data with the schema picked by req.SourceID and req.Fingerprint.
func (s *Service) Decode(ctx context.Context, req entities.CodecRequest) (*entities.DecodeResult, error) {
	snap, err := s.snapshotForRequest(ctx, req)
	if err != nil {
		return &entities.DecodeResult{
			Status: entities.DecodeFailed, MessageType: req.MessageType, SourceID: req.SourceID,
			Error: snapshotError(req.SourceID, err).Error(),
		}, nil
	}
	return decodeWith(snap, req.Data, req.MessageType, req.Framing), nil
}

// DecodeWire reads a payload without a schema.
func (s *Service) DecodeWire(data []byte) *entities.WireDump {
	fields, valid, err := protoutils.DecodeWire(data)
	dump := &entities.WireDump{Fields: fields, ValidBytes: valid}
	if err != nil {
		dump.Error = err.Error()
	}
	return dump
}

// decodeWith decodes a payload as a type of snap.
func decodeWith(snap *registry.Snapshot, data []byte, messageType string, framing entities.Framing) *entities.DecodeResult {
	r := &entities.DecodeResult{Status: entities.DecodeFailed, MessageType: messageType, SourceID: snap.SourceID}
	md, ok := snap.Schema.Message(messageType)
	if !ok {
		r.Error = fmt.Sprintf("Proto type '%s' not found in source '%s' (revision '%s').", messageType, snap.SourceID, snap.Revision)
		return r
	}
	msg, offset, err := protoutils.Unframe(data, framing)
	if err != nil {
		r.Error = fmt.Sprintf("Cannot unwrap the %s framing: %v", framing.Kind, err)
		return r
	}

	d := snap.Schema.Decode(md, msg)
	if d.Complete() {
		r.Status, r.Decoded, r.ValidBytes = entities.DecodeComplete, d.JSON, len(data)
		return r
	}
	if framing.Kind == entities.FramingNone {
		for _, w := range protoutils.FindFramings(data) {
			if inner := snap.Schema.Decode(md, w.Message); inner.Complete() || (inner.Declared && w.Framing.Kind != entities.FramingDelimited) {
				r.Status, r.Framing = entities.DecodeMismatch, w.Framing
				r.Error = fmt.Sprintf("The payload is in %s framing: set that framing on the mapping.", framingNames[w.Framing.Kind])
				return r
			}
		}
	}
	if reason := mismatch(d, msg, messageType); reason != "" {
		r.Status, r.Error = entities.DecodeMismatch, reason
		return r
	}

	r.Status, r.Decoded, r.Issues, r.IssueCount = entities.DecodePartial, d.JSON, d.Issues, d.IssueCount
	switch {
	case d.Err == nil:
		r.ValidBytes = len(data)
	case offset < 0:
		r.Error = fmt.Sprintf("The decompressed message breaks after %d of %d bytes: %v", d.ValidBytes, len(msg), d.Err)
	default:
		r.ValidBytes = offset + d.ValidBytes
		r.Error = fmt.Sprintf("The field at byte %d breaks: %v", r.ValidBytes, d.Err)
	}
	return r
}

var framingNames = map[entities.FramingKind]string{
	entities.FramingGRPC:      "gRPC",
	entities.FramingConfluent: "Confluent",
	entities.FramingDelimited: "varint-delimited",
}

// mismatch tells why data is not a message of the type at all, empty when a part of it is.
func mismatch(d *protoutils.Decoded, data []byte, messageType string) string {
	content := entities.DetectContentType(data)
	switch {
	case d.Err != nil && content == entities.ContentTypeText:
		return fmt.Sprintf("The payload is plain text and does not decode as %s.", messageType)
	case d.Err != nil && content == entities.ContentTypeJSON:
		return fmt.Sprintf("The payload is JSON and does not decode as %s.", messageType)
	case d.Err != nil && !d.Declared:
		return fmt.Sprintf("The payload does not decode as %s: %v. If the producer adds a prefix, the mapping needs a custom framing.", messageType, d.Err)
	case !d.Declared:
		return fmt.Sprintf("The payload holds no field that %s declares, so it is probably another type.", messageType)
	default:
		return ""
	}
}

// DecodeMessages decodes messages through their mappings and, with detect, detected types.
func (s *Service) DecodeMessages(ctx context.Context, messages []*entities.Message, detect bool) {
	started := time.Now()
	dec := s.newDecoder(ctx, detect)
	decode := func(ctx context.Context, msg *entities.Message) error {
		defer panics.Handle(ctx)
		data, err := base64.StdEncoding.DecodeString(msg.DataBase64)
		if err != nil {
			msg.Decoding = &entities.DecodeResult{Status: entities.DecodeFailed, Error: fmt.Sprintf("Invalid base64 payload: %v", err)}
			return nil
		}
		msg.Decoding = dec.Decode(ctx, msg.Subject, data)
		return nil
	}
	s.decodeEach(ctx, messages, decode)

	// A subject learns its type from any of its messages, so the ones read before that get a second look: the same payload
	// must not look different depending on its place on the page.
	if detect {
		var undetected []*entities.Message
		for _, msg := range messages {
			if msg.Decoding == nil && msg.ContentType == entities.ContentTypeBinary && dec.learned(msg.Subject) {
				undetected = append(undetected, msg)
			}
		}
		s.decodeEach(ctx, undetected, decode)
	}

	s.logger.DebugContext(ctx, "messages decoded", slog.Duration("took", time.Since(started)), slog.Int("messages", len(messages)))
}

func (s *Service) decodeEach(ctx context.Context, messages []*entities.Message, decode func(context.Context, *entities.Message) error) {
	workers := 1
	if len(messages) >= decodeParallelFrom {
		workers = min(runtime.GOMAXPROCS(0), decodeConcurrencyMax)
	}
	//nolint:errcheck // decode never fails; a canceled ctx leaves the rest undecoded, and nobody waits for them
	_ = concurrency.Process(ctx, messages, decode, concurrency.WithConcurrency[*entities.Message](workers))
}
