// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package live is the thin Connect adapter for the live subscription service;
// session logic lives in internal/services/live.
package live

import (
	"context"
	"net/http"
	"time"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/convcodecs"
	"github.com/dmit-4884/natscope/internal/transports/deadline"
	"github.com/dmit-4884/natscope/internal/transports/grpc/interceptors"
	"github.com/dmit-4884/natscope/internal/transports/grpc/pbconv"

	"google.golang.org/protobuf/types/known/timestamppb"

	livesvc "github.com/dmit-4884/natscope/internal/services/live"
	livepb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/live"
	liveconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/live/grpc_nats_liveconnect"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// writeTimeout bounds one write to a client that stopped reading.
const writeTimeout = 10 * time.Second

// liveMessageOpts converts entities.NatsMessage to natspb.NatsMessage.
// IgnoreZeroValues keeps empty Stream nil: codecs bypass the primitive registry.
var liveMessageOpts = []convert.Option{
	pbconv.ProtoCodecs,
	convert.WithCodecs(convcodecs.BytesBase64),
	convert.WithFieldMappings(map[string]string{"Data": "DataBase64"}),
	convert.WithValueMode(convert.IgnoreZeroValues),
}

// Handler is the Connect adapter for the live service.
type Handler struct {
	service livesvc.Service
}

// New creates a new live handler.
func New(service livesvc.Service) *Handler {
	return &Handler{service: service}
}

// HTTPHandler returns the Connect route + handler; live errors use the shared
// interceptor. A client that stops reading loses its stream.
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	opts = append(opts, connect.WithInterceptors(
		interceptors.NewHandlerErrorInterceptor(nil),
	))
	path, handler := liveconnect.NewLiveServiceHandler(h, opts...)
	return path, deadline.Writes(handler, writeTimeout)
}

// Subscribe is the server-streaming endpoint: hands the session to the live
// service and converts each emitted event back to proto for the stream.
func (h *Handler) Subscribe(
	ctx context.Context,
	req *connect.Request[livepb.SubscribeRequest],
	stream *connect.ServerStream[livepb.LiveEvent],
) error {
	return h.service.Subscribe(ctx, toSubscribeRequest(req.Msg), func(ev *entities.LiveEvent) error {
		return stream.Send(toProtoLiveEvent(ev))
	})
}

// kvChangeOpts converts entities.KVChange to natspb.KVChange: Value bytes go out base64-encoded.
var kvChangeOpts = []convert.Option{
	pbconv.ProtoCodecs,
	convert.WithCodecs(convcodecs.BytesBase64),
}

// WatchKV is the server-streaming endpoint for the changes of a KeyValue bucket.
func (h *Handler) WatchKV(
	ctx context.Context,
	req *connect.Request[livepb.WatchKVRequest],
	stream *connect.ServerStream[livepb.WatchKVEvent],
) error {
	in := req.Msg
	return h.service.WatchKV(ctx, &entities.KVWatchRequest{
		ConnectionID: in.GetConnectionId(),
		Bucket:       in.GetBucket(),
		Filter:       in.GetFilter(),
		Browser:      toBrowser(in.GetBrowser()),
	}, func(ev entities.KVWatchEvent) error {
		return stream.Send(&livepb.WatchKVEvent{
			Changes: slices.To(ev.Changes, func(c entities.KVChange) *natspb.KVChange {
				return convert.Convert(&c, &natspb.KVChange{}, kvChangeOpts...)
			}),
			Offline: ev.Offline,
			Reread:  ev.Reread,
		})
	})
}

// toSubscribeRequest reads the request; the source is a oneof, which the converter does not know.
func toSubscribeRequest(in *livepb.SubscribeRequest) *entities.LiveSubscribeRequest {
	out := &entities.LiveSubscribeRequest{
		ConnectionID:    in.GetConnectionId(),
		MaxDisplayRate:  in.MaxDisplayRate,
		MaxPayloadBytes: in.MaxPayloadBytes,
		Browser:         toBrowser(in.GetBrowser()),
	}
	if in.GetFilter() != nil {
		convert.Convert(in.GetFilter(), &out.Filter)
	}
	if stream := in.GetStream(); stream != nil {
		out.Stream = convert.Convert(stream, &entities.LiveStreamSource{}, pbconv.ProtoCodecs)
	}
	if subjects := in.GetSubjects(); subjects != nil {
		out.Subjects = &entities.LiveSubjectsSource{Subjects: subjects.GetSubjects(), Exclude: subjects.GetExclude()}
	}
	return out
}

func toBrowser(in *livepb.LiveBrowser) *entities.LiveBrowser {
	if in == nil {
		return nil
	}
	return &entities.LiveBrowser{ID: in.GetId(), TakeOver: in.GetTakeOver()}
}

// toProtoLiveEvent expands the entities.LiveEvent union into the proto oneof.
func toProtoLiveEvent(ev *entities.LiveEvent) *livepb.LiveEvent {
	out := &livepb.LiveEvent{}
	switch {
	case ev.Started != nil:
		out.Event = &livepb.LiveEvent_Started{
			Started: convert.Convert(ev.Started, &livepb.LiveStarted{}, pbconv.ProtoCodecs),
		}
	case ev.Batch != nil:
		out.Event = &livepb.LiveEvent_Batch{Batch: &livepb.LiveBatch{
			Entries:  slices.To(ev.Batch.Entries, toProtoLiveEntry),
			Counters: toProtoLiveCounters(ev.Batch.Counters),
		}}
	case ev.Stats != nil:
		out.Event = &livepb.LiveEvent_Stats{Stats: &livepb.LiveStats{
			Counters:          toProtoLiveCounters(ev.Stats.Counters),
			MessagesPerSecond: ev.Stats.MessagesPerSecond,
			BytesPerSecond:    ev.Stats.BytesPerSecond,
			SeenAt:            timestamppb.New(ev.Stats.SeenAt),
		}}
	case ev.Error != nil:
		liveErr := &livepb.LiveError{
			Code:    ev.Error.Code,
			Message: ev.Error.Message,
		}
		if ev.Error.Access != nil {
			liveErr.Access = convert.Convert(ev.Error.Access, &natspb.AccessCheck{}, pbconv.ProtoCodecs)
		}
		out.Event = &livepb.LiveEvent_Error{Error: liveErr}
	case ev.Reload != nil:
		out.Event = &livepb.LiveEvent_Reload{Reload: &livepb.LiveReload{Cause: livepb.LiveReload_Cause(ev.Reload.Cause)}}
	case ev.Connection != nil:
		out.Event = &livepb.LiveEvent_Connection{
			Connection: &livepb.LiveConnection{Connected: ev.Connection.Connected},
		}
	}
	return out
}

func toProtoLiveCounters(c entities.LiveCounters) *livepb.LiveCounters {
	return &livepb.LiveCounters{Received: c.Received, Filtered: c.Filtered, Skipped: c.Skipped, Sequence: c.Sequence}
}

func toProtoLiveEntry(e entities.LiveEntry) *livepb.LiveEntry {
	if e.Gap != nil {
		return &livepb.LiveEntry{Entry: &livepb.LiveEntry_Gap{Gap: convert.Convert(e.Gap, &livepb.LiveGap{}, pbconv.ProtoCodecs)}}
	}
	return &livepb.LiveEntry{Entry: &livepb.LiveEntry_Message{Message: toProtoLiveBatchMessage(e.Message)}}
}

// toProtoLiveMessage converts a raw NatsMessage to proto; kept distinct from
// the batch variant for isolated testing.
func toProtoLiveMessage(msg *entities.NatsMessage) *natspb.NatsMessage {
	pb := convert.Convert(msg, &natspb.NatsMessage{}, liveMessageOpts...)
	pb.Headers = pbconv.MessageHeadersToProto(msg.Header)
	pb.DataSize = int32(len(msg.Data))
	pb.ContentType = string(msg.DetectContentType())
	if pb.Timestamp == nil {
		pb.Timestamp = timestamppb.New(time.Now())
	}
	return pb
}

// toProtoLiveBatchMessage layers the decoded fields onto toProtoLiveMessage.
func toProtoLiveBatchMessage(m *entities.LiveMessage) *natspb.NatsMessage {
	pb := toProtoLiveMessage(&m.NatsMessage)
	pb.Decoding = pbconv.DecodeResultToProto(m.Decoding)
	pb.Truncated = m.Truncated
	// Use pre-truncate size so the UI badge shows the real size, not the preview
	// size.
	if m.OriginalSize > 0 {
		pb.DataSize = int32(m.OriginalSize)
	}
	return pb
}
