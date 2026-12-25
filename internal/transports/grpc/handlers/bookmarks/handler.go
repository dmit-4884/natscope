// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package bookmarks serves the BookmarksService.
package bookmarks

import (
	"context"
	"net/http"

	"connectrpc.com/connect"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/transports/grpc/interceptors"
	"github.com/dmit-4884/natscope/internal/transports/grpc/pbconv"

	bookmarkssvc "github.com/dmit-4884/natscope/internal/services/bookmarks"
	bookmarkspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/bookmarks/v1/bookmarks"
	bookmarksconnect "github.com/dmit-4884/natscope/proto/gen/services/grpc/bookmarks/v1/bookmarks/grpc_bookmarksconnect"
	bookmarkstypespb "github.com/dmit-4884/natscope/proto/gen/types/bookmarks"
)

// Handler implements the Connect BookmarksServiceHandler interface.
type Handler struct {
	service bookmarkssvc.Service
}

// New creates a new BookmarksService handler.
func New(service bookmarkssvc.Service) *Handler {
	return &Handler{service: service}
}

// HTTPHandler returns the Connect route + handler.
func (h *Handler) HTTPHandler(opts ...connect.HandlerOption) (string, http.Handler) {
	opts = append(opts, connect.WithInterceptors(interceptors.NewHandlerErrorInterceptor(nil)))
	return bookmarksconnect.NewBookmarksServiceHandler(h, opts...)
}

func toProto(b *entities.Bookmark) *bookmarkstypespb.Bookmark {
	return convert.Convert(
		b,
		&bookmarkstypespb.Bookmark{},
		convert.WithEmbeddedStructs(convert.EmbeddedFillAlways),
		pbconv.ProtoCodecs,
	)
}

// ListBookmarks returns every bookmark of a connection.
func (h *Handler) ListBookmarks(
	ctx context.Context,
	req *connect.Request[bookmarkspb.ListBookmarksRequest],
) (*connect.Response[bookmarkspb.ListBookmarksResponse], error) {
	list, err := h.service.List(ctx, req.Msg.GetConnectionId())
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&bookmarkspb.ListBookmarksResponse{Bookmarks: slices.To(list, toProto)}), nil
}

// CreateBookmark bookmarks a stored message.
func (h *Handler) CreateBookmark(
	ctx context.Context,
	req *connect.Request[bookmarkspb.CreateBookmarkRequest],
) (*connect.Response[bookmarkspb.CreateBookmarkResponse], error) {
	bookmark, err := h.service.Create(ctx, convert.Convert(req.Msg, &entities.BookmarkCreate{}, pbconv.ProtoCodecs))
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&bookmarkspb.CreateBookmarkResponse{Bookmark: toProto(bookmark)}), nil
}

// UpdateBookmark changes the note of a bookmark.
func (h *Handler) UpdateBookmark(
	ctx context.Context,
	req *connect.Request[bookmarkspb.UpdateBookmarkRequest],
) (*connect.Response[bookmarkspb.UpdateBookmarkResponse], error) {
	bookmark, err := h.service.SetNote(ctx, req.Msg.GetId(), req.Msg.GetNote())
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&bookmarkspb.UpdateBookmarkResponse{Bookmark: toProto(bookmark)}), nil
}

// DeleteBookmark deletes a bookmark.
func (h *Handler) DeleteBookmark(
	ctx context.Context,
	req *connect.Request[bookmarkspb.DeleteBookmarkRequest],
) (*connect.Response[bookmarkspb.DeleteBookmarkResponse], error) {
	if err := h.service.Delete(ctx, req.Msg.GetId()); err != nil {
		return nil, err
	}
	return connect.NewResponse(&bookmarkspb.DeleteBookmarkResponse{}), nil
}
