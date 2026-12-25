// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package connections

import (
	"context"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsurl"
	"github.com/dmit-4884/natscope/internal/transports/errstatus"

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
	v.URLs = slices.To(natsurl.StripCredentials(c.URLs), natsurl.MaskURL)
	if v.Meta != nil && v.Meta.LastError != nil {
		v.Meta.LastError = new(natsurl.MaskURL(*v.Meta.LastError))
	}
	return *v
}

func (t *Toolset) serverInfo(ctx context.Context, _ *mcp.CallToolRequest, in mcptransport.ConnectionArg) (*mcp.CallToolResult, serverView, error) {
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, serverView{}, err
	}
	client, err := t.stats(ctx, connID)
	if err != nil {
		return nil, serverView{}, err
	}
	info, err := client.GetServerInfo(ctx)
	if err != nil {
		return nil, serverView{}, err
	}
	view := convert.Convert(info, &serverView{}, convert.WithIgnoreFields("JetstreamErr"))
	if info.JetstreamErr != nil {
		view.JetstreamErr = errstatus.Message(ctx, info.JetstreamErr)
	}
	return nil, *view, nil
}
