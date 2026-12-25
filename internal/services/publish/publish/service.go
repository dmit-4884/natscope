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
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"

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

// Service implements publishsvc.Service.
type Service struct {
	connections     natssvc.ConnectionManager
	publisher       natssvc.ClientAs[natsclient.Publisher]
	requester       natssvc.ClientAs[natsclient.Requester]
	protoService    protosvc.Codec
	historyService  historysvc.Service
	settingsService settingssvc.Service
	mappingsService mappingssvc.Service
	logger          *slog.Logger
}

// New creates a new publish coordinator service.
func New(
	connections natssvc.ConnectionManager,
	publisher natssvc.ClientAs[natsclient.Publisher],
	requester natssvc.ClientAs[natsclient.Requester],
	protoService protosvc.Codec,
	historyService historysvc.Service,
	settingsService settingssvc.Service,
	mappingsService mappingssvc.Service,
) *Service {
	return &Service{
		connections:     connections,
		publisher:       publisher,
		requester:       requester,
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

	if err := natssubject.ValidateLiteralSubject(in.Subject); err != nil {
		return nil, err
	}
	if err := validateHeaderNames(in.Headers); err != nil {
		return nil, err
	}
	if err := s.connections.EnsureWritable(ctx, in.ConnectionID); err != nil && refused(err) {
		return nil, err
	}
	if err := s.checkMapping(ctx, in); err != nil {
		return nil, err
	}

	data, encErr := s.resolvePayload(ctx, in)
	if encErr != nil {
		failure := softFailure(*encErr)
		if inHistory(in) {
			client, err := s.publisher(context.WithoutCancel(ctx), in.ConnectionID)
			if !errors.Is(err, errs.ErrSavedConnectionNotFound) {
				failure.HistoryErr = s.recordHistory(ctx, in, client, nil, len(data), encErr)
			}
		}
		return failure, nil
	}

	pubCtx, cancel := corecontext.ApplyTimeout(ctx, s.publishTimeout(ctx))
	defer cancel()

	// The history names the server of this very client, even when the connection is edited or lost meanwhile.
	client, err := s.publisher(pubCtx, in.ConnectionID)
	var ack *entities.PubAck
	switch {
	case err != nil:
	case in.Core:
		err = client.Publish(pubCtx, in.Subject, data, in.Headers)
	default:
		ack, err = client.PublishToStream(pubCtx, in.Subject, data, expectingStream(in))
	}
	if err != nil && refused(err) {
		return nil, err
	}

	result := &entities.PublishResult{Stream: in.Stream}
	switch {
	case err != nil:
		result = publishFailure(err)
	case ack != nil:
		result = &entities.PublishResult{
			Stream:       ack.Stream,
			Sequence:     ack.Sequence,
			Duplicate:    ack.Duplicate,
			CounterValue: ptr.WrapNonZero(ack.Value),
		}
	}
	if inHistory(in) {
		result.HistoryErr = s.recordHistory(ctx, in, client, ack, len(data), result.Error)
	}
	return result, nil
}

// inHistory reports whether the history keeps a message: it has those of streams.
func inHistory(in *entities.PublishRequest) bool { return !in.Core || in.Stream != "" }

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
		result.Access = new(entities.DeniedAccess(permErr.Operation, permErr.Subject))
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
	if err != nil || cfg.Publish == nil || cfg.Publish.PublishTimeoutSec == nil {
		return defaultPublishTimeout
	}
	return time.Duration(*cfg.Publish.PublishTimeoutSec) * time.Second
}

// recordHistory persists one publish attempt: ack is nil and errMsg set when it failed, client is nil when there was none.
// The publish has settled by then: a client that has gone does not keep
// it out of history, and a history error does not turn it into a failure.
func (s *Service) recordHistory(
	ctx context.Context,
	in *entities.PublishRequest,
	client natsclient.Publisher,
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

	var connURL string
	if client != nil {
		connURL = client.URL()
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
