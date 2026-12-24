// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package connections

import (
	"context"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	grpchelpers "github.com/dmit-4884/natscope/internal/transports/grpc/helpers"
	mcptransport "github.com/dmit-4884/natscope/internal/transports/mcp"
)

func (t *Toolset) listConnections(ctx context.Context, _ *mcp.CallToolRequest, _ struct{}) (*mcp.CallToolResult, listConnectionsOutput, error) {
	all, err := t.conns.List(ctx)
	if err != nil {
		return nil, listConnectionsOutput{}, err
	}
	return nil, listConnectionsOutput{Connections: mcptransport.Items(slices.To(all, redact))}, nil
}

func redact(c *entities.SavedConnection) connectionView {
	v := convert.Convert(c, &connectionView{}, mcptransport.ViewCodecs, convert.WithEmbeddedStructs(convert.EmbeddedFillAlways))
	v.URLs = slices.To(natsutil.StripCredentials(c.URLs), natsutil.MaskURL)
	if v.Meta != nil && v.Meta.LastError != nil {
		v.Meta.LastError = new(natsutil.MaskURL(*v.Meta.LastError))
	}
	return *v
}

func (t *Toolset) serverInfo(ctx context.Context, _ *mcp.CallToolRequest, in mcptransport.ConnectionArg) (*mcp.CallToolResult, serverView, error) {
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, serverView{}, err
	}
	info, err := t.stats.GetServerInfo(ctx, connID)
	if err != nil {
		return nil, serverView{}, err
	}
	view := convert.Convert(info, &serverView{}, convert.WithIgnoreFields("JetstreamErr"))
	if info.JetstreamErr != nil {
		view.JetstreamErr = grpchelpers.ErrorMessage(ctx, info.JetstreamErr)
	}
	return nil, *view, nil
}
