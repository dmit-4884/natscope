// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package messages

import (
	"context"
	"log/slog"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"

	slogx "github.com/altessa-s/go-slogx"
	messagessvc "github.com/dmit-4884/natscope/internal/services/messages"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
)

// Service implements messagessvc.Service.
type Service struct {
	streams         natssvc.ClientAs[natsclient.StreamReader]
	protoService    protosvc.Codec
	settingsService settingssvc.Service
	logger          *slog.Logger
}

// New creates a new messages coordinator service.
func New(
	streams natssvc.ClientAs[natsclient.StreamReader],
	protoService protosvc.Codec,
	settingsService settingssvc.Service,
) *Service {
	return &Service{
		streams:         streams,
		protoService:    protoService,
		settingsService: settingsService,
		logger:          slog.Default().With(slogx.Module("service:messages")),
	}
}

// skipDecodeMultiplier skips proto decode when raw payload exceeds this many ×
// MaxPayloadBytes — decoded JSON would surely blow the cap too (waste).
const skipDecodeMultiplier = 8

// List applies settings defaults, fetches, decodes, and cuts payloads and decoded JSON to the cap.
func (s *Service) List(ctx context.Context, in *entities.MessageListRequest) (*entities.MessagesResponse, error) {
	opts := s.buildOptions(ctx, in)
	// What is not decoded is needed only as far as the list shows it.
	opts.CutPayloadsOver = decodeLimit(opts.MaxPayloadBytes)

	client, err := s.streams(ctx, in.ConnectionID)
	if err != nil {
		return nil, err
	}
	resp, err := client.GetMessages(ctx, in.StreamName, opts)
	if err != nil {
		return nil, err
	}

	// Decode only messages small enough to yield a useful preview; oversized
	// ones get a tiny clip anyway.
	toDecodeList := resp.Messages
	if opts.MaxPayloadBytes > 0 {
		toDecodeList = decodeableMessages(resp.Messages, opts.MaxPayloadBytes)
	}

	// A small compressed payload may decode to megabytes, so no decoded form waits for the rest of the page. The payload
	// itself stays whole until the end: a message may be decoded again once its subject has a type.
	s.protoService.DecodeMessages(ctx, toDecodeList, s.settingsService.DetectsTypes(ctx), func(m *entities.Message) {
		previewDecoded(m, int(opts.MaxPayloadBytes))
	})

	for _, m := range resp.Messages {
		cutPayload(m, int(opts.MaxPayloadBytes))
	}
	return resp, nil
}

// decodeableMessages filters messages whose raw size might still fit
// maxBytes after decode; pointer identity propagates results with no copy.
func decodeableMessages(msgs []*entities.Message, maxBytes int32) []*entities.Message {
	out := make([]*entities.Message, 0, len(msgs))
	for _, m := range msgs {
		if int64(m.DataSize) <= decodeLimit(maxBytes) {
			out = append(out, m)
		}
	}
	return out
}

// decodeLimit is the size of the largest payload decoded for a preview of maxBytes.
func decodeLimit(maxBytes int32) int64 {
	return int64(maxBytes) * skipDecodeMultiplier
}

// Get fetches and decodes a single message, with the full payload unless the request caps it.
func (s *Service) Get(ctx context.Context, in *entities.MessageGetRequest) (*entities.Message, error) {
	client, err := s.streams(ctx, in.ConnectionID)
	if err != nil {
		return nil, err
	}
	msg, err := client.GetMessage(ctx, in.StreamName, in.Sequence)
	if err != nil {
		return nil, err
	}
	s.protoService.DecodeMessages(ctx, []*entities.Message{msg}, s.settingsService.DetectsTypes(ctx), nil)
	truncate(msg, int(in.MaxPayloadBytes))
	return msg, nil
}

// Next fetches and decodes the first matching message at or after the start sequence, with the full payload like Get.
func (s *Service) Next(ctx context.Context, in *entities.MessageNextRequest) (*entities.Message, error) {
	client, err := s.streams(ctx, in.ConnectionID)
	if err != nil {
		return nil, err
	}
	msg, err := client.GetNextMessage(ctx, in.StreamName, in.StartSeq, in.Subjects)
	if err != nil || msg == nil {
		return nil, err
	}
	s.protoService.DecodeMessages(ctx, []*entities.Message{msg}, s.settingsService.DetectsTypes(ctx), nil)
	return msg, nil
}

// buildOptions builds NATS-service options, applying user-settings
// fall-throughs for unset fields. Unreadable settings fall back to defaults.
func (s *Service) buildOptions(ctx context.Context, in *entities.MessageListRequest) entities.GetMessagesOptions {
	opts := entities.GetMessagesOptions{
		Direction:   in.Direction,
		FetchMethod: in.FetchMethod,
	}
	if in.SubjectFilter != nil {
		opts.SubjectFilter = *in.SubjectFilter
	}
	if in.StartSeq != nil {
		opts.StartSeq = *in.StartSeq
	}
	if in.StartTime != nil {
		opts.StartTime = in.StartTime
	}
	if in.Limit != nil {
		opts.Limit = int(*in.Limit)
	}
	// Request-level override has highest precedence; we still apply settings
	// fall-through below when nil.
	if in.MaxPayloadBytes != nil {
		opts.MaxPayloadBytes = *in.MaxPayloadBytes
	}

	cfg, err := s.settingsService.Get(ctx)
	if err != nil || cfg == nil || cfg.Messages == nil {
		// Apply server defaults only if the caller did not pin a value.
		if in.MaxPayloadBytes == nil {
			opts.MaxPayloadBytes = entities.DefaultMaxPayloadBytesInList
		}
		if opts.FetchMethod == "" {
			opts.FetchMethod = entities.DefaultFetchMethod
		}
		return opts
	}
	if opts.Limit == 0 && cfg.Messages.DefaultPageSize != nil {
		opts.Limit = int(*cfg.Messages.DefaultPageSize)
	}
	if opts.Direction == "" && cfg.Messages.DefaultDirection != nil {
		opts.Direction = *cfg.Messages.DefaultDirection
	}
	if opts.FetchMethod == "" && cfg.Messages.FetchMethod != nil {
		opts.FetchMethod = *cfg.Messages.FetchMethod
	}
	if opts.FetchMethod == "" {
		opts.FetchMethod = entities.DefaultFetchMethod
	}
	if in.MaxPayloadBytes == nil {
		switch {
		case cfg.Messages.MaxPayloadBytesInList != nil:
			opts.MaxPayloadBytes = *cfg.Messages.MaxPayloadBytesInList
		default:
			opts.MaxPayloadBytes = entities.DefaultMaxPayloadBytesInList
		}
	}
	return opts
}

// truncate cuts the payload and the decoded form of a message to maxBytes each; 0 keeps both whole.
func truncate(m *entities.Message, maxBytes int) {
	cutPayload(m, maxBytes)
	previewDecoded(m, maxBytes)
}

// cutPayload keeps the first maxBytes of a longer payload; 0 keeps it whole.
func cutPayload(m *entities.Message, maxBytes int) {
	if maxBytes <= 0 {
		return
	}
	if m.DataSize == 0 {
		m.DataSize = base64DecodedLen(m.DataBase64)
	}
	base64Cap := max(maxBytes/base64RawGroup, 1) * base64GroupSize
	if m.DataSize > maxBytes && len(m.DataBase64) > base64Cap {
		m.Truncated = true
		m.DataBase64 = strings.Clone(m.DataBase64[:base64Cap])
	}
}

// previewDecoded keeps only a preview of a decoded form over maxBytes, as JSON cut at a byte is none; 0 keeps it whole. A
// preview may be longer than a small maxBytes, so call it once per decoded form.
func previewDecoded(m *entities.Message, maxBytes int) {
	if maxBytes <= 0 || m.Decoding == nil || len(m.Decoding.Decoded) <= maxBytes {
		return
	}
	m.Truncated = true
	m.Decoding.Decoded = protoschema.PreviewJSON(m.Decoding.Decoded)
}

// base64 emits 4 chars per 3 raw bytes; group sizes for length math.
const (
	base64GroupSize = 4
	base64RawGroup  = 3
)

// base64DecodedLen returns the decoded byte length of a (possibly padded)
// base64 string. Unparsable input returns 0, matching DetectContentType.
func base64DecodedLen(s string) int {
	n := len(s) / base64GroupSize * base64RawGroup
	if n == 0 {
		return 0
	}
	const (
		base64DoublePad = 2 // "==" trailer → 2 fewer raw bytes
		base64SinglePad = 1 // "=" trailer → 1 fewer raw byte
	)
	switch {
	case strings.HasSuffix(s, "=="):
		return n - base64DoublePad
	case strings.HasSuffix(s, "="):
		return n - base64SinglePad
	default:
		return n
	}
}

var _ messagessvc.Service = (*Service)(nil)
