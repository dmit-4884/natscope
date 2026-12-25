// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package bookmarks implements the bookmarks service.
package bookmarks

import (
	"context"
	"strings"

	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"

	bookmarkssvc "github.com/dmit-4884/natscope/internal/services/bookmarks"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	storage "github.com/dmit-4884/natscope/internal/storages/bookmarks"
)

var _ bookmarkssvc.Service = (*Service)(nil)

// Service implements bookmarks.Service over a Storage.
type Service struct {
	storage storage.Storage
	streams natssvc.ClientAs[natsclient.StreamReader]
}

// New creates a new bookmarks Service.
func New(st storage.Storage, streams natssvc.ClientAs[natsclient.StreamReader]) *Service {
	return &Service{storage: st, streams: streams}
}

// Create asks the stream itself about the message: what the user looks at may be from a stream that was made anew since.
func (s *Service) Create(ctx context.Context, in *entities.BookmarkCreate) (*entities.Bookmark, error) {
	_ = normalize.Normalize(in) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	client, err := s.streams(ctx, in.ConnectionID)
	if err != nil {
		return nil, err
	}
	stream, err := client.GetStreamInfo(ctx, in.StreamName)
	if err != nil {
		return nil, err
	}
	message, err := client.GetMessage(ctx, in.StreamName, in.Sequence)
	if err != nil {
		return nil, err
	}
	if message.Timestamp.UnixMilli() != in.MessageTime.UnixMilli() {
		return nil, errs.ErrBookmarkOtherMessage
	}
	return s.storage.Add(ctx, &entities.Bookmark{
		BaseEntity:      *entities.New(),
		ConnectionID:    in.ConnectionID,
		StreamName:      in.StreamName,
		StreamCreatedAt: stream.Created,
		Sequence:        in.Sequence,
		Subject:         message.Subject,
		MessageTime:     message.Timestamp,
		Note:            in.Note,
	})
}

// List returns every bookmark of a connection, last added first.
func (s *Service) List(ctx context.Context, connectionID string) ([]*entities.Bookmark, error) {
	return s.storage.List(ctx, connectionID)
}

// SetNote changes the note of a bookmark.
func (s *Service) SetNote(ctx context.Context, id, note string) (*entities.Bookmark, error) {
	return s.storage.Update(ctx, id, func(existing *entities.Bookmark) {
		existing.Note = strings.TrimSpace(note)
		existing.Touch()
	})
}

// Delete removes a bookmark.
func (s *Service) Delete(ctx context.Context, id string) error {
	return s.storage.Delete(ctx, id)
}
