// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package publish

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"maps"
	"strings"
	"time"

	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	slogx "github.com/altessa-s/go-slogx"
	historysvc "github.com/dmit-4884/natscope/internal/services/history"
	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	publishsvc "github.com/dmit-4884/natscope/internal/services/publish"
	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
)

// defaultPublishTimeout applies when Settings.Publish.PublishTimeoutSec is
// unset.
const defaultPublishTimeout = 10 * time.Second

const (
	expectedStreamHeader   = "Nats-Expected-Stream"
	counterIncrementHeader = "Nats-Incr"
)

// natsDeps bundles the narrow NATS roles the publish service needs: connection
// URL lookup, stream publishing and core requests. The roles are injected
// separately so fx can resolve each, then embedded here for internal use.
type natsDeps struct {
	natssvc.ConnectionManager
	natssvc.Publisher
	natssvc.Requester
}

// Service implements publishsvc.Service.
type Service struct {
	natsService     natsDeps
	protoService    protosvc.Codec
	historyService  historysvc.Service
	settingsService settingssvc.Service
	mappingsService mappingssvc.Service
	logger          *slog.Logger
}

// New creates a new publish coordinator service.
func New(
	connManager natssvc.ConnectionManager,
	publisher natssvc.Publisher,
	requester natssvc.Requester,
	protoService protosvc.Codec,
	historyService historysvc.Service,
	settingsService settingssvc.Service,
	mappingsService mappingssvc.Service,
) *Service {
	return &Service{
		natsService:     natsDeps{connManager, publisher, requester},
		protoService:    protoService,
		historyService:  historyService,
		settingsService: settingsService,
		mappingsService: mappingsService,
		logger:          slog.Default().With(slogx.Module("service:publish")),
	}
}

// Publish runs the full pipeline; every user-actionable failure becomes a PublishResult.Error (see package doc).
// A malformed subject or header name fails first with a transport error.
func (s *Service) Publish(ctx context.Context, in *entities.PublishRequest) (*entities.PublishResult, error) {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	if err := natsutil.ValidateLiteralSubject(in.Subject); err != nil {
		return nil, err
	}
	if err := natsutil.ValidateHeaderNames(in.Headers); err != nil {
		return nil, err
	}
	if err := s.natsService.EnsureWritable(ctx, in.ConnectionID); err != nil && refused(err) {
		return nil, err
	}
	if err := s.checkMapping(ctx, in); err != nil {
		return nil, err
	}

	data, encErr := s.resolvePayload(ctx, in)
	if encErr != nil {
		failure := softFailure(*encErr)
		if !in.Core || in.Stream != "" {
			failure.HistoryErr = s.recordHistory(ctx, in, nil, len(data), encErr)
		}
		return failure, nil
	}

	pubCtx, cancel := corecontext.ApplyTimeout(ctx, s.publishTimeout(ctx))
	defer cancel()

	if in.Core {
		return s.publishCore(pubCtx, in, data)
	}

	ack, err := s.natsService.PublishToStream(pubCtx, in.ConnectionID, in.Subject, data, expectingStream(in))
	if err != nil {
		if refused(err) {
			return nil, err
		}
		failure := publishFailure(err)
		failure.HistoryErr = s.recordHistory(ctx, in, nil, len(data), failure.Error)
		return failure, nil
	}

	result := &entities.PublishResult{
		HistoryErr:   s.recordHistory(ctx, in, ack, len(data), nil),
		Stream:       ack.Stream,
		Sequence:     ack.Sequence,
		Duplicate:    ack.Duplicate,
		CounterValue: ptr.WrapNonZero(ack.Value),
	}
	return result, nil
}

func (s *Service) publishCore(ctx context.Context, in *entities.PublishRequest, data []byte) (*entities.PublishResult, error) {
	err := s.natsService.Publish(ctx, in.ConnectionID, in.Subject, data, in.Headers)
	if err != nil && refused(err) {
		return nil, err
	}
	result := &entities.PublishResult{Stream: in.Stream}
	if err != nil {
		result = publishFailure(err)
	}
	if in.Stream != "" {
		result.HistoryErr = s.recordHistory(ctx, in, nil, len(data), result.Error)
	}
	return result, nil
}

// expectingStream returns the headers with the one that makes NATS refuse the message when another stream takes its
// subject. A header the user set stays, and a counter increment takes none.
func expectingStream(in *entities.PublishRequest) map[string][]string {
	if in.Stream == "" || len(in.Headers[expectedStreamHeader]) > 0 || len(in.Headers[counterIncrementHeader]) > 0 {
		return in.Headers
	}
	headers := maps.Clone(in.Headers)
	if headers == nil {
		headers = make(map[string][]string, 1)
	}
	headers[expectedStreamHeader] = []string{in.Stream}
	return headers
}

// checkMapping refuses a message encoded for a mapping the subject does not have any more.
func (s *Service) checkMapping(ctx context.Context, in *entities.PublishRequest) error {
	if !in.FromMapping {
		return nil
	}
	mapping := s.mappingsService.Resolver(ctx).Resolve(in.Subject)
	if mapping == nil {
		mapping = &entities.SubjectMapping{Framing: in.Framing}
	}
	if mapping.MessageType != ptr.Unwrap(in.MessageType) || mapping.SourceID != ptr.Unwrap(in.SourceID) ||
		ptr.Unwrap(mapping.PinnedFingerprint) != ptr.Unwrap(in.SchemaFingerprint) || !mapping.Framing.Equal(in.Framing) {
		return &errs.MappingChangedError{Subject: in.Subject, MessageType: mapping.MessageType}
	}
	return nil
}

func refused(err error) bool {
	return errors.Is(err, errs.ErrSavedConnectionNotFound) || errors.Is(err, errs.ErrConnectionReadOnly)
}

func publishFailure(err error) *entities.PublishResult {
	// Joined errors put each part on a line of its own.
	result := softFailure(strings.ReplaceAll(err.Error(), "\n", ": "))
	switch {
	case errors.Is(err, errs.ErrNATSConnectionClosed):
		result = softFailure("The connection to NATS is down. If it broke after the message left, the stream may have stored it, " +
			"so check before you publish it again.")
	case errors.Is(err, errs.ErrNATSTimeout):
		result = softFailure("NATS did not confirm the message in time. The stream may still have stored it, so check before you publish it again.")
	}
	if permErr, ok := errors.AsType[*errs.NATSPermissionError](err); ok {
		result.Access = &entities.AccessCheck{Status: entities.AccessDenied, Operation: permErr.Operation, Subject: permErr.Subject}
	}
	return result
}

// resolvePayload returns the bytes to publish: Raw when set, Data proto-encoded when
// MessageType is set, else verbatim; non-nil pointer means encode failed.
func (s *Service) resolvePayload(ctx context.Context, in *entities.PublishRequest) ([]byte, *string) {
	if in.Raw != nil {
		return in.Raw, nil
	}
	if in.MessageType == nil || *in.MessageType == "" {
		return []byte(in.Data), nil
	}
	if in.SourceID == nil || *in.SourceID == "" {
		msg := "choose the proto source of the message type"
		return nil, &msg
	}

	req := entities.CodecRequest{
		JSON:        []byte(in.Data),
		SourceID:    *in.SourceID,
		MessageType: *in.MessageType,
		Framing:     in.Framing,
	}
	if in.SchemaFingerprint != nil {
		req.Fingerprint = *in.SchemaFingerprint
	}

	encoded, err := s.protoService.EncodeRaw(ctx, req)
	if err != nil {
		msg := err.Error()
		return nil, &msg
	}
	return encoded, nil
}

// publishTimeout reads PublishTimeoutSec, falling back to defaultPublishTimeout
// when missing or unreadable.
func (s *Service) publishTimeout(ctx context.Context) time.Duration {
	cfg, err := s.settingsService.Get(ctx)
	if err != nil || cfg == nil || cfg.Publish == nil || cfg.Publish.PublishTimeoutSec == nil {
		return defaultPublishTimeout
	}
	return time.Duration(*cfg.Publish.PublishTimeoutSec) * time.Second
}

// recordHistory persists one publish attempt: ack is nil and errMsg set when it
// failed. The publish has settled by then: a client that has gone does not keep
// it out of history, and a history error does not turn it into a failure.
func (s *Service) recordHistory(
	ctx context.Context,
	in *entities.PublishRequest,
	ack *entities.PubAck,
	payloadSize int,
	errMsg *string,
) error {
	ctx = context.WithoutCancel(ctx)
	encoding := entities.EncodingTypeJSON
	var msgType string
	switch {
	case in.MessageType != nil && *in.MessageType != "":
		msgType = *in.MessageType
		encoding = entities.EncodingTypeProtobuf
	case !json.Valid([]byte(in.Data)):
		encoding = entities.EncodingTypeText
	}

	connURL, urlErr := s.natsService.GetConnectionURL(ctx, in.ConnectionID)
	if urlErr != nil && errors.Is(urlErr, errs.ErrSavedConnectionNotFound) {
		// Skip history for a connection id that doesn't exist.
		return nil
	}

	create := &entities.PublishHistoryCreate{
		ConnectionID:   &in.ConnectionID,
		ConnectionURL:  connURL,
		Subject:        in.Subject,
		SubjectPattern: in.SubjectPattern,
		EncodingType:   encoding,
		MessageType:    msgType,
		PayloadJSON:    in.Data,
		PayloadSize:    payloadSize,
		Success:        errMsg == nil,
		Headers:        in.Headers,
		Error:          errMsg,
		Stream:         in.Stream,
	}
	if ack != nil {
		create.Stream = ack.Stream
		create.Duplicate = ack.Duplicate
		create.Sequence = ptr.WrapNonZero(ack.Sequence)
	}

	_, err := s.historyService.Record(ctx, create)
	if err != nil {
		s.logger.ErrorContext(ctx, "failed to record publish history",
			slogx.Error(err),
			slog.String("subject", in.Subject))
	}
	return err
}

func softFailure(msg string) *entities.PublishResult {
	return &entities.PublishResult{Error: &msg}
}

var _ publishsvc.Service = (*Service)(nil)
