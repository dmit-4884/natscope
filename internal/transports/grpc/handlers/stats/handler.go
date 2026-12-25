// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package stats

import (
	"context"
	"net/http"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/transports/errstatus"
	"github.com/dmit-4884/natscope/internal/transports/grpc/pbconv"

	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	statspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/stats"
	statsconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/stats/grpc_nats_statsconnect"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// Handler implements the Connect StatsServiceHandler interface.
type Handler struct {
	stats       natssvc.ClientAs[natsclient.StatsReader]
	connections natssvc.ConnectionManager
}

// New creates a new StatsService handler.
func New(stats natssvc.ClientAs[natsclient.StatsReader], connections natssvc.ConnectionManager) *Handler {
	return &Handler{stats: stats, connections: connections}
}

// HTTPHandler returns the Connect route and handler.
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	return statsconnect.NewStatsServiceHandler(h, opts...)
}

// GetAllConsumers returns every readable consumer across all streams, with the streams and the unreadable ones.
func (h *Handler) GetAllConsumers(
	ctx context.Context,
	req *connect.Request[statspb.GetAllConsumersRequest],
) (*connect.Response[statspb.GetAllConsumersResponse], error) {
	client, err := h.stats(ctx, req.Msg.ConnectionId)
	if err != nil {
		return nil, err
	}
	overview, err := client.GetConsumersOverview(ctx)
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
	health, err := h.connections.GetConnectionHealth(ctx, req.Msg.ConnectionId)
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
	client, err := h.stats(ctx, req.Msg.ConnectionId)
	if err != nil {
		return nil, err
	}
	info, err := client.GetServerInfo(ctx)
	if err != nil {
		return nil, err
	}
	pb := convert.Convert(info, &natspb.ServerInfo{})
	if info.JetstreamErr != nil {
		pb.JetstreamError = errstatus.Message(ctx, info.JetstreamErr)
	}
	return connect.NewResponse(&statspb.GetServerInfoResponse{ServerInfo: pb}), nil
}
