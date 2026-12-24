// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package templates

import (
	"context"
	"net/http"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/transports/grpc/helpers"

	templatessvc "github.com/dmit-4884/natscope/internal/services/templates"
	templatespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/templates/v1/templates"
	templatesconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/templates/v1/templates/grpc_templatesconnect"
	templatestypespb "github.com/dmit-4884/natscope/proto/gen/types/templates"
)

// Handler implements the Connect TemplatesServiceHandler interface.
type Handler struct {
	service templatessvc.Service
}

// New creates a new TemplatesService handler.
func New(service templatessvc.Service) *Handler {
	return &Handler{service: service}
}

// HTTPHandler returns the Connect route + handler, registering
// StatusErrorConvert as an interceptor.
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	opts = append(opts, connect.WithInterceptors(
		grpchelpers.NewHandlerErrorInterceptor(h.StatusErrorConvert),
	))
	return templatesconnect.NewTemplatesServiceHandler(h, opts...)
}

func toProto(t *entities.MessageTemplate) *templatestypespb.MessageTemplate {
	if t == nil {
		return nil
	}
	out := convert.Convert(
		t,
		&templatestypespb.MessageTemplate{},
		convert.WithEmbeddedStructs(convert.EmbeddedFillAlways),
		convert.WithIgnoreFields("Headers"),
		grpchelpers.ProtoCodecs,
	)
	out.Headers = grpchelpers.MessageHeadersToProto(t.Headers)
	return out
}

func toCreate(in *templatespb.TemplateBulkCreateItem) *entities.MessageTemplateCreate {
	out := convert.Convert(in, &entities.MessageTemplateCreate{}, convert.WithIgnoreFields("Headers"))
	out.Headers = grpchelpers.MessageHeadersFromProto(in.Headers)
	return out
}

// CreateTemplate creates a new template.
func (h *Handler) CreateTemplate(
	ctx context.Context,
	req *connect.Request[templatespb.CreateTemplateRequest],
) (*connect.Response[templatespb.CreateTemplateResponse], error) {
	in := req.Msg
	createReq := convert.Convert(in, &entities.MessageTemplateCreate{}, convert.WithIgnoreFields("Headers"))
	createReq.Headers = grpchelpers.MessageHeadersFromProto(in.Headers)
	t, err := h.service.Create(ctx, createReq)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&templatespb.CreateTemplateResponse{Template: toProto(t)}), nil
}

// UpdateTemplate applies a partial update to an existing template.
func (h *Handler) UpdateTemplate(
	ctx context.Context,
	req *connect.Request[templatespb.UpdateTemplateRequest],
) (*connect.Response[templatespb.UpdateTemplateResponse], error) {
	in := req.Msg
	updateReq := convert.Convert(in, &entities.MessageTemplateUpdate{}, convert.WithIgnoreFields("Headers", "Wildcards"))
	if in.Headers != nil {
		if updateReq.Headers = grpchelpers.MessageHeadersFromProto(in.Headers.Values); updateReq.Headers == nil {
			updateReq.Headers = map[string][]string{}
		}
	}
	if in.Wildcards != nil {
		if in.Wildcards.Values == nil {
			updateReq.Wildcards = []string{}
		} else {
			updateReq.Wildcards = in.Wildcards.Values
		}
	}

	t, err := h.service.Update(ctx, updateReq)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&templatespb.UpdateTemplateResponse{Template: toProto(t)}), nil
}

// GetTemplate retrieves a template by id.
func (h *Handler) GetTemplate(
	ctx context.Context,
	req *connect.Request[templatespb.GetTemplateRequest],
) (*connect.Response[templatespb.GetTemplateResponse], error) {
	t, err := h.service.Get(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&templatespb.GetTemplateResponse{Template: toProto(t)}), nil
}

// ListTemplates returns templates with AIP-158 pagination (page_token→cursor,
// page_size→limit).
func (h *Handler) ListTemplates(
	ctx context.Context,
	req *connect.Request[templatespb.ListTemplatesRequest],
) (*connect.Response[templatespb.ListTemplatesResponse], error) {
	in := req.Msg
	listReq := &entities.MessageTemplatesList{}
	if ps := in.GetPageSize(); ps > 0 {
		listReq.Limit = new(int64(ps))
	}
	listReq.Cursor = in.GetPageToken()
	listReq.IncludeTotalCount = in.GetIncludeTotalCount()

	list, err := h.service.List(ctx, listReq)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&templatespb.ListTemplatesResponse{
		Templates:     slices.To(list.Items, toProto),
		NextPageToken: list.NextCursor,
		TotalSize:     list.Total,
	}), nil
}

// DeleteTemplate removes a template.
func (h *Handler) DeleteTemplate(
	ctx context.Context,
	req *connect.Request[templatespb.DeleteTemplateRequest],
) (*connect.Response[templatespb.DeleteTemplateResponse], error) {
	if err := h.service.Delete(ctx, req.Msg.Id); err != nil {
		return nil, err
	}
	return connect.NewResponse(&templatespb.DeleteTemplateResponse{}), nil
}

// BatchCreateTemplates inserts each item as a new template.
func (h *Handler) BatchCreateTemplates(
	ctx context.Context,
	req *connect.Request[templatespb.BatchCreateTemplatesRequest],
) (*connect.Response[templatespb.BatchCreateTemplatesResponse], error) {
	in := req.Msg
	created, err := h.service.BulkCreate(ctx, slices.To(in.Templates, toCreate))
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&templatespb.BatchCreateTemplatesResponse{Created: int32(created)}), nil
}

// DeleteAllTemplates removes every stored template.
func (h *Handler) DeleteAllTemplates(
	ctx context.Context,
	_ *connect.Request[templatespb.DeleteAllTemplatesRequest],
) (*connect.Response[templatespb.DeleteAllTemplatesResponse], error) {
	n, err := h.service.DeleteAll(ctx)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&templatespb.DeleteAllTemplatesResponse{Deleted: int32(n)}), nil
}
