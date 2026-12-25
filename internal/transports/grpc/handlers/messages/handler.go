// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package messages

import (
	"context"
	"net/http"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/types/ptr"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/transports/grpc/interceptors"
	"github.com/dmit-4884/natscope/internal/transports/grpc/pbconv"

	messagessvc "github.com/dmit-4884/natscope/internal/services/messages"
	messagespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/messages"
	messagesconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/messages/grpc_nats_messagesconnect"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// Handler implements the Connect MessagesServiceHandler interface.
type Handler struct {
	service messagessvc.Service
}

// New creates a new MessagesService handler.
func New(service messagessvc.Service) *Handler {
	return &Handler{service: service}
}

// HTTPHandler returns the Connect route + handler; uses the shared error
// interceptor (no handler-private domain errors).
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	opts = append(opts, connect.WithInterceptors(
		interceptors.NewHandlerErrorInterceptor(nil),
	))
	return messagesconnect.NewMessagesServiceHandler(h, opts...)
}

// ListMessages returns messages from a stream.
func (h *Handler) ListMessages(
	ctx context.Context,
	req *connect.Request[messagespb.ListMessagesRequest],
) (*connect.Response[messagespb.ListMessagesResponse], error) {
	in := req.Msg
	// StartTime (*timestamppb.Timestamp <-> *time.Time) is handled by the tspb
	// codec; Direction is an enum -> domain string with no codec, mapped below.
	listReq := convert.Convert(in, &entities.MessageListRequest{},
		pbconv.ProtoCodecs, convert.WithIgnoreFields("Direction"))
	listReq.Direction = directionFromProto(in.Direction)

	resp, err := h.service.List(ctx, listReq)
	if err != nil {
		return nil, err
	}

	return connect.NewResponse(&messagespb.ListMessagesResponse{
		HasMore:          resp.HasMore,
		NextSeq:          resp.NextSeq,
		Messages:         slices.To(resp.Messages, messageToProto),
		StreamFirstSeq:   resp.FirstSeq,
		StreamNumDeleted: uint64(resp.NumDeleted), //nolint:gosec // a count
	}), nil
}

// GetMessage returns a single message by sequence number.
func (h *Handler) GetMessage(
	ctx context.Context,
	req *connect.Request[messagespb.GetMessageRequest],
) (*connect.Response[messagespb.GetMessageResponse], error) {
	msg, err := h.service.Get(ctx, convert.Convert(req.Msg, &entities.MessageGetRequest{}))
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&messagespb.GetMessageResponse{Message: messageToProto(msg)}), nil
}

// GetNextMessage returns the first message at or after a sequence that matches the filters.
func (h *Handler) GetNextMessage(
	ctx context.Context,
	req *connect.Request[messagespb.GetNextMessageRequest],
) (*connect.Response[messagespb.GetNextMessageResponse], error) {
	msg, err := h.service.Next(ctx, convert.Convert(req.Msg, &entities.MessageNextRequest{}))
	if err != nil {
		return nil, err
	}
	resp := &messagespb.GetNextMessageResponse{}
	if msg != nil {
		resp.Message = messageToProto(msg)
	}
	return connect.NewResponse(resp), nil
}

// directionFromProto maps the Direction enum to the entity string; UNSPECIFIED
// becomes empty for the settings-driven default.
func directionFromProto(d messagespb.Direction) string {
	switch d {
	case messagespb.Direction_DIRECTION_FORWARD:
		return "forward"
	case messagespb.Direction_DIRECTION_BACKWARD:
		return "backward"
	case messagespb.Direction_DIRECTION_UNSPECIFIED:
		return ""
	default:
		return ""
	}
}

func messageToProto(m *entities.Message) *natspb.NatsMessage {
	pb := convert.Convert(m, &natspb.NatsMessage{}, pbconv.ProtoCodecs, convert.WithIgnoreFields("Headers", "Decoding"))
	pb.Headers = pbconv.MessageHeadersToProto(m.Headers)
	pb.Decoding = pbconv.DecodeResultToProto(m.Decoding)
	return pb
}

// SearchMessages streams a budgeted search through a stream: progress, batches of matches and a summary.
func (h *Handler) SearchMessages(
	ctx context.Context,
	req *connect.Request[messagespb.SearchMessagesRequest],
	stream *connect.ServerStream[messagespb.SearchMessagesResponse],
) error {
	in := convert.Convert(req.Msg, &entities.MessageSearchRequest{}, pbconv.ProtoCodecs, convert.WithIgnoreFields("Direction"))
	in.Direction = directionFromProto(req.Msg.GetDirection())
	return h.service.Search(ctx, in, func(event *entities.MessageSearchEvent) error {
		return stream.Send(searchEventToProto(event))
	})
}

// searchEventToProto converts one search event to its wire form.
func searchEventToProto(event *entities.MessageSearchEvent) *messagespb.SearchMessagesResponse {
	switch {
	case event.Done != nil:
		done := convert.Convert(event.Done, &messagespb.SearchDone{}, convert.WithIgnoreFields("NextSeq"))
		done.RangeFirstSeq, done.RangeLastSeq = event.Done.RangeFirst, event.Done.RangeLast
		done.NextSeq = ptr.WrapNonZero(event.Done.NextSeq)
		return &messagespb.SearchMessagesResponse{Event: &messagespb.SearchMessagesResponse_Done{Done: done}}
	case event.Progress != nil:
		progress := convert.Convert(event.Progress, &messagespb.SearchProgress{}, convert.WithIgnoreFields("ResumeSeq"))
		progress.RangeFirstSeq, progress.RangeLastSeq = event.Progress.RangeFirst, event.Progress.RangeLast
		progress.ResumeSeq = ptr.WrapNonZero(event.Progress.ResumeSeq)
		return &messagespb.SearchMessagesResponse{Event: &messagespb.SearchMessagesResponse_Progress{Progress: progress}}
	default:
		return &messagespb.SearchMessagesResponse{Event: &messagespb.SearchMessagesResponse_Matches{
			Matches: &messagespb.SearchMatches{Messages: slices.To(event.Matches, messageToProto)},
		}}
	}
}
