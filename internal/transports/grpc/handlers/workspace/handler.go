// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package workspace exposes the WorkspaceService Connect handler for workspace
// export/import.
package workspace

import (
	"context"
	"errors"
	"net/http"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/transports/errstatus"
	"github.com/dmit-4884/natscope/internal/transports/grpc/interceptors"

	"google.golang.org/grpc/codes"

	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
	workspacepb "github.com/dmit-4884/natscope/proto/gen/services/grpc/workspace/v1/workspace"
	workspaceconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/workspace/v1/workspace/grpc_workspaceconnect"
)

// maxRequestBytes fits a workspace file of the largest size in either encoding of the RPC: JSON carries bytes as base64.
const maxRequestBytes = entities.WorkspaceFileMaxBytes/3*4 + 1<<20

// Handler implements the Connect WorkspaceServiceHandler interface.
type Handler struct {
	service workspacesvc.Service
}

// New creates a new WorkspaceService handler.
func New(service workspacesvc.Service) *Handler {
	return &Handler{service: service}
}

// HTTPHandler returns the Connect route + handler, registering
// StatusErrorConvert as the per-handler error interceptor.
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	opts = append(opts, connect.WithReadMaxBytes(maxRequestBytes), connect.WithInterceptors(
		interceptors.NewHandlerErrorInterceptor(h.StatusErrorConvert),
	))
	return workspaceconnect.NewWorkspaceServiceHandler(h, opts...)
}

// StatusErrorConvert passes on what is wrong with a file and maps the other errors to Connect codes via the shared
// converter.
func (h *Handler) StatusErrorConvert(ctx context.Context, err error) error {
	if fileErr, ok := errors.AsType[*errs.WorkspaceFileError](err); ok {
		return errstatus.New(codes.InvalidArgument, fileErr.Error(), "WORKSPACE_FILE_UNUSABLE")
	}
	if problems, ok := errors.AsType[*errs.WorkspaceProblemsError](err); ok {
		return errstatus.New(codes.InvalidArgument, problems.Error(), "WORKSPACE_ENTRIES_REFUSED")
	}
	return errstatus.Convert(ctx, err)
}

// ListSections returns the registered sections with counts.
func (h *Handler) ListSections(
	ctx context.Context,
	_ *connect.Request[workspacepb.ListSectionsRequest],
) (*connect.Response[workspacepb.ListSectionsResponse], error) {
	infos, err := h.service.ListSections(ctx)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&workspacepb.ListSectionsResponse{
		Sections: *convert.Convert(infos, &[]*workspacepb.SectionInfo{}),
	}), nil
}

// ExportWorkspace serializes the selected sections.
func (h *Handler) ExportWorkspace(
	ctx context.Context,
	req *connect.Request[workspacepb.ExportWorkspaceRequest],
) (*connect.Response[workspacepb.ExportWorkspaceResponse], error) {
	payload, err := h.service.Export(ctx, req.Msg.GetSectionKeys())
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&workspacepb.ExportWorkspaceResponse{Payload: payload}), nil
}

// ValidateWorkspace tells what an import would do.
func (h *Handler) ValidateWorkspace(
	ctx context.Context,
	req *connect.Request[workspacepb.ValidateWorkspaceRequest],
) (*connect.Response[workspacepb.ValidateWorkspaceResponse], error) {
	preview, err := h.service.Validate(ctx, entities.WorkspaceImport{
		Payload: req.Msg.GetPayload(), Keys: req.Msg.GetSectionKeys(), Strategy: strategyFromProto(req.Msg.GetStrategy()),
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&workspacepb.ValidateWorkspaceResponse{
		Reports:      reportsToProto(preview.Reports),
		FileSections: preview.FileSections,
		PlanId:       preview.PlanID,
	}), nil
}

// ImportWorkspace applies the selected sections.
func (h *Handler) ImportWorkspace(
	ctx context.Context,
	req *connect.Request[workspacepb.ImportWorkspaceRequest],
) (*connect.Response[workspacepb.ImportWorkspaceResponse], error) {
	reports, err := h.service.Import(ctx, entities.WorkspaceImport{
		Payload: req.Msg.GetPayload(), Keys: req.Msg.GetSectionKeys(), Strategy: strategyFromProto(req.Msg.GetStrategy()),
		PlanID: req.Msg.GetPlanId(),
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&workspacepb.ImportWorkspaceResponse{Reports: reportsToProto(reports)}), nil
}

func reportsToProto(reports []entities.WorkspaceSectionReport) []*workspacepb.SectionReport {
	return *convert.Convert(reports, &[]*workspacepb.SectionReport{})
}

func strategyFromProto(s workspacepb.Strategy) entities.WorkspaceStrategy {
	if s == workspacepb.Strategy_STRATEGY_REPLACE {
		return entities.WorkspaceStrategyReplace
	}
	return entities.WorkspaceStrategyMerge
}
