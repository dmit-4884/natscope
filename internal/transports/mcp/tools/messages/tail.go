// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package messages

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/dmit-4884/natscope/internal/entities"

	corectx "github.com/altessa-s/go-atlas-core/context"
	mcptransport "github.com/dmit-4884/natscope/internal/transports/mcp"
)

var errTailFull = errors.New("tail reached maxMessages")

type tailCollector struct {
	mu      sync.Mutex
	out     tailOutput
	max     int
	limit   int
	started time.Time
}

func (c *tailCollector) emit(ev *entities.LiveEvent) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	switch {
	case ev.Batch != nil:
		c.out.Dropped = ev.Batch.Counters.Skipped
		for _, entry := range ev.Batch.Entries {
			if entry.Message == nil {
				continue
			}
			c.out.Messages = append(c.out.Messages, newLiveMessageView(entry.Message, c.limit))
			if len(c.out.Messages) >= c.max {
				return errTailFull
			}
		}
	case ev.Error != nil:
		c.out.Errors = append(c.out.Errors, ev.Error.Message)
	}
	return nil
}

func (c *tailCollector) result(now time.Time) tailOutput {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.out.StoppedBy = "timeout"
	if len(c.out.Messages) >= c.max {
		c.out.StoppedBy = "maxMessages"
	}
	if elapsed := now.Sub(c.started).Seconds(); elapsed > 0 {
		c.out.PerSecond = int64(math.Round(float64(len(c.out.Messages)) / elapsed))
	}
	return c.out
}

func tailNote(in tailInput) string {
	if in.MaxMessages <= maxTailMessages {
		return ""
	}
	return fmt.Sprintf("maxMessages is capped at %d; %d messages were collected at most", maxTailMessages, maxTailMessages)
}

func (t *Toolset) tailSubject(ctx context.Context, _ *mcp.CallToolRequest, in tailInput) (*mcp.CallToolResult, tailOutput, error) {
	connID, err := t.conns.Resolve(ctx, in.Connection)
	if err != nil {
		return nil, tailOutput{}, err
	}

	maxMessages := mcptransport.Limit(in.MaxMessages, defaultTailMessages, maxTailMessages)
	limit := payloadLimit(in.MaxPayloadBytes, maxMessages)
	req := &entities.LiveSubscribeRequest{ConnectionID: connID, MaxPayloadBytes: new(int32(limit))}
	if in.Stream != "" {
		req.Stream = &entities.LiveStreamSource{Name: in.Stream, SubjectFilter: in.Subject}
	} else {
		req.Subjects = &entities.LiveSubjectsSource{Subjects: []string{in.Subject}}
	}
	collector := &tailCollector{
		out:     tailOutput{Messages: []liveMessageView{}, Note: tailNote(in)},
		max:     maxMessages,
		limit:   limit,
		started: time.Now(),
	}

	tailCtx, cancel := corectx.ApplyTimeout(ctx, time.Duration(mcptransport.Limit(in.Seconds, defaultTailSeconds, maxTailSeconds))*time.Second)
	defer cancel()

	err = t.live.Subscribe(tailCtx, req, collector.emit)
	switch {
	case err != nil && !errors.Is(err, errTailFull):
		return nil, tailOutput{}, err
	case err == nil && ctx.Err() != nil:
		return nil, tailOutput{}, ctx.Err()
	}
	return nil, collector.result(time.Now()), nil
}

func newLiveMessageView(m *entities.LiveMessage, limit int) liveMessageView {
	nm := m.NatsMessage
	v := liveMessageView{
		Subject:  nm.Subject,
		Stream:   nm.Stream,
		Sequence: nm.Sequence,
		Headers:  nm.Header,
		Size:     max(m.OriginalSize, len(nm.Data)),
		Decoding: mcptransport.NewDecoding(m.Decoding),
	}
	if !nm.Timestamp.IsZero() {
		v.Timestamp = &nm.Timestamp
	}
	fitDecoded(&v.Decoding, &v.Body, &v.Truncated, limit, func() (*mcptransport.Body, bool) {
		return mcptransport.NewBody(nm.Data, limit, m.Truncated)
	})
	return v
}
