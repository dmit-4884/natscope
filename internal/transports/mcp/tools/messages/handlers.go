// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package messages

import (
	"context"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"

	mcptransport "github.com/dmit-4884/natscope/internal/transports/mcp"
)

func newMessageView(m *entities.Message, limit int) messageView {
	v := convert.Convert(m, &messageView{}, convert.WithIgnoreFields("Decoding", "Truncated"))
	v.Decoding = mcptransport.NewDecoding(m.Decoding)
	fitDecoded(&v.Decoding, &v.Body, &v.Truncated, limit, func() (*mcptransport.Body, bool) {
		return mcptransport.NewBodyFromBase64(m.DataBase64, limit, m.Truncated)
	})
	return *v
}

// fitDecoded puts the decoded form into body as clipped text when it is over limit bytes, and the raw payload when the
// decoded form is missing or incomplete. A decoded form that is a string is a preview the server clipped before.
func fitDecoded(d *mcptransport.Decoding, body **mcptransport.Body, truncated *bool, limit int, raw func() (*mcptransport.Body, bool)) {
	switch {
	case len(d.Decoded) > limit:
		*body, *truncated = mcptransport.NewBody(d.Decoded, limit, true)
		d.Decoded = nil
	case d.Complete():
		*truncated = d.Decoded[0] == '"'
	default:
		*body, *truncated = raw()
	}
}

func (t *Toolset) findMessages(ctx context.Context, _ *mcp.CallToolRequest, in findMessagesInput) (*mcp.CallToolResult, findMessagesOutput, error) {
	now := time.Now()
	search, isSearch, err := searchRequest(in, now)
	if err != nil {
		return nil, findMessagesOutput{}, err
	}
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, findMessagesOutput{}, err
	}
	if isSearch {
		search.ConnectionID = connID
		return t.searchMessages(ctx, search)
	}

	req, err := listRequest(in, now)
	if err != nil {
		return nil, findMessagesOutput{}, err
	}
	req.ConnectionID = connID
	resp, err := t.messages.List(ctx, req)
	if err != nil {
		return nil, findMessagesOutput{}, err
	}
	limit := int(*req.MaxPayloadBytes)
	return nil, findMessagesOutput{
		Messages: mcptransport.Items(slices.To(resp.Messages, func(m *entities.Message) messageView { return newMessageView(m, limit) })),
		HasMore:  resp.HasMore,
		NextSeq:  resp.NextSeq,
	}, nil
}

func (t *Toolset) searchMessages(ctx context.Context, req *entities.MessageSearchRequest) (*mcp.CallToolResult, findMessagesOutput, error) {
	var found []*entities.Message
	var done *entities.MessageSearchDone
	err := t.messages.Search(ctx, req, func(event *entities.MessageSearchEvent) error {
		found = append(found, event.Matches...)
		if event.Done != nil {
			done = event.Done
		}
		return nil
	})
	if err != nil {
		return nil, findMessagesOutput{}, err
	}
	limit := int(*req.MaxPayloadBytes)
	out := findMessagesOutput{
		Messages: mcptransport.Items(slices.To(found, func(m *entities.Message) messageView { return newMessageView(m, limit) })),
	}
	if done != nil {
		out.HasMore, out.NextSeq, out.Scanned = done.NextSeq != 0, done.NextSeq, done.Scanned
	}
	return nil, out, nil
}

// pageWindow resolves where a page or search starts and in which direction it reads; a search may continue from
// startSeq inside the since window.
func pageWindow(in findMessagesInput, now time.Time, cursorWithSince bool) (*time.Time, entities.Direction, error) {
	since, err := mcptransport.Since(in.Since, now)
	if err != nil {
		return nil, "", err
	}
	if since != nil && in.StartSeq > 0 && !cursorWithSince {
		return nil, "", mcptransport.Errorf("pass either startSeq or since, not both")
	}

	direction := entities.Direction(in.Direction)
	switch direction {
	case "":
		direction = entities.DirectionBackward
		if since != nil || in.StartSeq > 0 {
			direction = entities.DirectionForward
		}
	case entities.DirectionForward, entities.DirectionBackward:
	default:
		return nil, "", mcptransport.Errorf("direction must be %q or %q", entities.DirectionForward, entities.DirectionBackward)
	}
	return since, direction, nil
}

// searchRequest turns a find_messages call with contains or header into a server-side search; ok is false otherwise.
func searchRequest(in findMessagesInput, now time.Time) (*entities.MessageSearchRequest, bool, error) {
	contains, header := in.Contains, in.Header
	if in.Regex && contains == "" {
		return nil, false, mcptransport.Errorf("regex needs contains")
	}
	if contains == "" && header == "" {
		return nil, false, nil
	}
	since, direction, err := pageWindow(in, now, true)
	if err != nil {
		return nil, false, err
	}

	pageSize := mcptransport.Limit(in.Limit, defaultPageSize, maxPageSize)
	name, value, _ := strings.Cut(header, "=")
	req := &entities.MessageSearchRequest{
		StreamName:      in.Stream,
		SubjectFilter:   in.Subject,
		Direction:       direction,
		FromTime:        since,
		Text:            contains,
		Regex:           in.Regex,
		HeaderName:      strings.TrimSpace(name),
		HeaderValue:     strings.TrimSpace(value),
		MaxPayloadBytes: new(int32(payloadLimit(in.MaxPayloadBytes, pageSize))),
		MaxMatches:      pageSize,
	}
	if in.StartSeq > 0 {
		req.CursorSeq = new(in.StartSeq)
	}
	return req, true, nil
}

func listRequest(in findMessagesInput, now time.Time) (*entities.MessageListRequest, error) {
	since, direction, err := pageWindow(in, now, false)
	if err != nil {
		return nil, err
	}

	pageSize := mcptransport.Limit(in.Limit, defaultPageSize, maxPageSize)
	req := &entities.MessageListRequest{
		StreamName:      in.Stream,
		StartTime:       since,
		Direction:       direction,
		Limit:           new(int64(pageSize)),
		MaxPayloadBytes: new(int32(payloadLimit(in.MaxPayloadBytes, pageSize))),
	}
	if in.StartSeq > 0 {
		req.StartSeq = new(in.StartSeq)
	}
	if subject := in.Subject; subject != "" {
		req.SubjectFilter = &subject
	}
	return req, nil
}

func (t *Toolset) getMessage(ctx context.Context, _ *mcp.CallToolRequest, in getMessageInput) (*mcp.CallToolResult, messageView, error) {
	if in.Seq == 0 {
		return nil, messageView{}, mcptransport.Errorf("seq must be a positive stream sequence")
	}
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, messageView{}, err
	}
	msg, err := t.messages.Get(ctx, &entities.MessageGetRequest{ConnectionID: connID, StreamName: in.Stream, Sequence: in.Seq})
	if err != nil {
		return nil, messageView{}, err
	}
	return nil, newMessageView(msg, mcptransport.Limit(in.MaxPayloadBytes, defaultMessagePayload, maxPayload)), nil
}

func payloadLimit(requested, count int) int {
	return min(mcptransport.Limit(requested, defaultPagePayload, maxPayload), max(responsePayloadBudget/count, minMessagePayload))
}
