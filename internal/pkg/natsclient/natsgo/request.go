// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/convcodecs"
)

// replyOpts maps a nats.Msg reply → entities.Reply. IgnoreZeroValues keeps a
// header-less reply's Headers nil; multi-value headers are joined.
var replyOpts = []convert.Option{
	convert.WithCodecs(convcodecs.StringSliceJoin),
	convert.WithFieldMappings(map[string]string{"Header": "Headers"}),
	convert.WithValueMode(convert.IgnoreZeroValues),
}

// Request sends a core NATS request and returns the reply of a service. A stream that collects the subject answers too,
// with the receipt of a publish and mostly first: that one only counts when nothing else comes before ctx ends. A
// permissions violation on the subject or on the reply inbox, or a lost connection, fails the request at once instead of
// letting it run into ctx's deadline.
func (c *Client) Request(
	ctx context.Context,
	subject string,
	data []byte,
	headers map[string][]string,
) (*entities.Reply, error) {
	if err := validateNATSSubjectLength("subject", subject); err != nil {
		return nil, wrapErr(err)
	}

	inbox := c.conn.NewInbox()
	msg := &nats.Msg{Subject: subject, Reply: inbox, Data: data, Header: headers}

	var result *entities.Reply
	err := c.permWatch.WatchInbox(ctx, []string{subject}, inbox, func(ctx context.Context) error {
		ctx, stop := c.untilDisconnect(ctx)
		defer stop()
		sub, err := c.conn.SubscribeSync(inbox)
		if err != nil {
			return err
		}
		defer sub.Unsubscribe() //nolint:errcheck // the inbox goes with the connection at the latest
		start := time.Now()
		if err = c.conn.PublishMsg(msg); err != nil {
			return err
		}
		result, err = awaitReply(ctx, sub, start)
		return err
	})
	switch {
	case errors.Is(err, nats.ErrNoResponders):
		return nil, errors.Join(errs.ErrNATSNoResponders, err)
	case err != nil:
		return nil, widenInboxDenial(wrapErr(err), c.inboxPrefix())
	}
	return result, nil
}

// awaitReply returns the first message on the inbox that is no receipt of a stream, or that receipt when nothing else comes.
func awaitReply(ctx context.Context, inbox *nats.Subscription, start time.Time) (*entities.Reply, error) {
	var receipt *entities.Reply
	for {
		msg, err := inbox.NextMsgWithContext(ctx)
		if err != nil {
			if cause := context.Cause(ctx); errors.Is(cause, nats.ErrDisconnected) {
				return nil, cause
			}
			if receipt != nil && errors.Is(err, context.DeadlineExceeded) {
				return receipt, nil
			}
			return nil, err
		}
		if len(msg.Data) == 0 && msg.Header.Get("Status") == "503" {
			return nil, nats.ErrNoResponders
		}
		reply := convert.Convert(msg, &entities.Reply{}, replyOpts...)
		reply.Duration = time.Since(start)
		stream, isReceipt := receiptOf(msg.Data)
		switch {
		case !isReceipt:
			if receipt != nil {
				reply.StoredIn = receipt.StoredIn
			}
			return reply, nil
		case receipt == nil:
			reply.StoredIn, reply.IsReceipt = stream, true
			receipt = reply
		}
	}
}

// receiptOf returns the stream that stored a request, when data is the receipt JetStream sends for a publish.
func receiptOf(data []byte) (stream string, ok bool) {
	var ack jetstream.PubAck
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&ack); err != nil || ack.Stream == "" || ack.Sequence == 0 {
		return "", false
	}
	return ack.Stream, true
}

// untilDisconnect returns a context that ends with the connection: a reply on its way then has nowhere to go.
func (c *Client) untilDisconnect(ctx context.Context) (_ context.Context, stop func()) {
	ctx, cancel := context.WithCancelCause(ctx)
	changed := c.conn.StatusChanged(nats.DISCONNECTED, nats.RECONNECTING, nats.CLOSED)
	go func() {
		// The channel closes when the listener goes.
		if _, open := <-changed; open {
			cancel(nats.ErrDisconnected)
		}
	}()
	return ctx, func() {
		c.conn.RemoveStatusListener(changed)
		cancel(nil)
	}
}

// replySubscription is the subject of the reply subscription nats.go shares between a connection's requests.
func replySubscription(conn *nats.Conn) string {
	inbox := conn.NewRespInbox()
	return inbox[:strings.LastIndexByte(inbox, '.')+1] + "*"
}

// inboxPrefix returns the subject prefix of this connection's reply inboxes,
// ending in "." so the permission watcher matches it as a prefix.
func (c *Client) inboxPrefix() string {
	if p := c.conn.Opts.InboxPrefix; p != "" {
		return p + "."
	}
	return nats.InboxPrefix
}
