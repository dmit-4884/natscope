// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package stats

import (
	"context"
	"net/http"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/transports/errstatus"
	"github.com/dmit-4884/natscope/internal/transports/grpc/interceptors"
	"github.com/dmit-4884/natscope/internal/transports/grpc/pbconv"

	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	statspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/stats"
	statsconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/stats/grpc_nats_statsconnect"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// natsDeps bundles the narrow NATS roles the stats handler needs: stream/consumer
// statistics plus connection health. The roles are injected separately so fx can
// resolve each, then embedded here for internal use.
type natsDeps struct {
	natssvc.StatsReader
	natssvc.ConnectionManager
}

// Handler implements the Connect StatsServiceHandler interface.
type Handler struct {
	natsService natsDeps
}

// New creates a new StatsService handler.
func New(statsReader natssvc.StatsReader, connManager natssvc.ConnectionManager) *Handler {
	return &Handler{natsService: natsDeps{statsReader, connManager}}
}

// HTTPHandler returns the Connect route + handler; uses the shared error
// interceptor.
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	opts = append(opts, connect.WithInterceptors(
		interceptors.NewHandlerErrorInterceptor(nil),
	))
	return statsconnect.NewStatsServiceHandler(h, opts...)
}

// GetAllConsumers returns every readable consumer across all streams, with the streams and the unreadable ones.
func (h *Handler) GetAllConsumers(
	ctx context.Context,
	req *connect.Request[statspb.GetAllConsumersRequest],
) (*connect.Response[statspb.GetAllConsumersResponse], error) {
	overview, err := h.natsService.GetConsumersOverview(ctx, req.Msg.ConnectionId)
	if err != nil {
		return nil, err
	}
	resp := convert.Convert(overview, &statspb.GetAllConsumersResponse{}, pbconv.ProtoCodecs)
	for i, unreadable := range overview.UnreadableStreams {
		if unreadable.Err != nil {
			resp.UnreadableStreams[i].Error = errstatus.Message(ctx, unreadable.Err)
		}
	}
	return connect.NewResponse(resp), nil
}

// GetHealth returns connection health status.
func (h *Handler) GetHealth(
	ctx context.Context,
	req *connect.Request[statspb.GetHealthRequest],
) (*connect.Response[statspb.GetHealthResponse], error) {
	health, err := h.natsService.GetConnectionHealth(ctx, req.Msg.ConnectionId)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&statspb.GetHealthResponse{
		Health: convert.Convert(health, &natspb.ConnectionHealth{}),
	}), nil
}

// GetServerInfo returns detailed NATS server information.
func (h *Handler) GetServerInfo(
	ctx context.Context,
	req *connect.Request[statspb.GetServerInfoRequest],
) (*connect.Response[statspb.GetServerInfoResponse], error) {
	info, err := h.natsService.GetServerInfo(ctx, req.Msg.ConnectionId)
	if err != nil {
		return nil, err
	}
	pb := convert.Convert(info, &natspb.ServerInfo{})
	if info.JetstreamErr != nil {
		pb.JetstreamError = errstatus.Message(ctx, info.JetstreamErr)
	}
	return connect.NewResponse(&statspb.GetServerInfoResponse{ServerInfo: pb}), nil
}
