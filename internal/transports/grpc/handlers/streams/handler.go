// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package streams

import (
	"context"
	"net/http"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/transports/grpc/interceptors"
	"github.com/dmit-4884/natscope/internal/transports/grpc/pbconv"

	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	streamspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/streams"
	streamsconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/streams/grpc_nats_streamsconnect"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// Handler implements the Connect StreamsServiceHandler interface.
type Handler struct {
	natsService natssvc.StreamReader
}

// New creates a new StreamsService handler.
func New(natsService natssvc.StreamReader) *Handler {
	return &Handler{natsService: natsService}
}

// HTTPHandler returns the Connect route + handler; uses the shared error
// interceptor.
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	opts = append(opts, connect.WithInterceptors(
		interceptors.NewHandlerErrorInterceptor(nil),
	))
	return streamsconnect.NewStreamsServiceHandler(h, opts...)
}

// ListStreams returns all streams for a connection.
func (h *Handler) ListStreams(
	ctx context.Context,
	req *connect.Request[streamspb.ListStreamsRequest],
) (*connect.Response[streamspb.ListStreamsResponse], error) {
	streamList, err := h.natsService.ListStreams(ctx, req.Msg.ConnectionId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&streamspb.ListStreamsResponse{
		Streams: *convert.Convert(streamList, &[]*natspb.StreamInfo{}, pbconv.ProtoCodecs),
	}), nil
}

// ListStreamNames returns the sorted stream names for a connection.
func (h *Handler) ListStreamNames(
	ctx context.Context,
	req *connect.Request[streamspb.ListStreamNamesRequest],
) (*connect.Response[streamspb.ListStreamNamesResponse], error) {
	names, err := h.natsService.ListStreamNames(ctx, req.Msg.ConnectionId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&streamspb.ListStreamNamesResponse{Names: names}), nil
}

// GetStream returns detailed information for a specific stream.
func (h *Handler) GetStream(
	ctx context.Context,
	req *connect.Request[streamspb.GetStreamRequest],
) (*connect.Response[streamspb.GetStreamResponse], error) {
	stream, err := h.natsService.GetStreamInfo(ctx, req.Msg.ConnectionId, req.Msg.StreamName)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&streamspb.GetStreamResponse{
		Stream: convert.Convert(stream, &natspb.StreamInfo{}, pbconv.ProtoCodecs),
	}), nil
}

// GetStreamRelations returns which streams source, mirror or republish into which.
func (h *Handler) GetStreamRelations(
	ctx context.Context,
	req *connect.Request[streamspb.GetStreamRelationsRequest],
) (*connect.Response[streamspb.GetStreamRelationsResponse], error) {
	relations, err := h.natsService.GetStreamRelations(ctx, req.Msg.ConnectionId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(convert.Convert(relations, &streamspb.GetStreamRelationsResponse{}, pbconv.ProtoCodecs)), nil
}
