// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// pageRead is one page to read: up to want messages of the subjects of filter, "" for every subject, from sequence from
// on in the direction of backward.
type pageRead struct {
	filter   string
	from     uint64
	want     int
	backward bool
	cut      payloadCut

	// maxBytes is how many bytes of payload a forward page holds at most, unless its first message has more; 0 is no limit.
	maxBytes int
}

// wholePageBytes bounds a page of whole payloads, which an export reads up to DefaultMaxMessageLimit at a time.
const wholePageBytes = 16 << 20

// enough reports whether count messages with that many bytes of payload are one more than the page takes.
func (r pageRead) enough(count, bytes int) bool {
	return count >= r.want || r.maxBytes > 0 && count > 1 && bytes > r.maxBytes
}

// GetMessages reads a page. The page is full unless the stream has no more messages for it, however far apart their
// sequences are, and HasMore tells whether the next one has any. A forward page of whole payloads is full at
// wholePageBytes too.
func (c *Client) GetMessages(
	ctx context.Context,
	streamName string,
	opts entities.GetMessagesOptions,
) (*entities.MessagesResponse, error) {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return nil, wrapErr(err)
	}
	if err := validateNATSSubjectLength("subject filter", opts.SubjectFilter); err != nil {
		return nil, wrapErr(err)
	}

	limit := opts.Limit
	if limit <= 0 {
		limit = defaultMessageLimit
	}
	limit = min(limit, defaultMaxMessageLimit)

	// Jump-to-time: resolve target time to a start sequence, then page as a
	// start_seq request would.
	if opts.StartTime != nil {
		seq, resolveErr := c.resolveSeqByTime(ctx, streamName, opts.FetchMethod, *opts.StartTime)
		if resolveErr != nil {
			return nil, resolveErr
		}
		opts.StartSeq = seq
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "get stream"))
	}
	info := stream.CachedInfo()

	read := pageRead{
		filter: allSubjects(opts.SubjectFilter), from: opts.StartSeq, want: limit + 1, backward: opts.Direction != entities.DirectionForward,
		cut: payloadCut{over: opts.CutPayloadsOver, to: int(opts.MaxPayloadBytes)},
	}
	if !read.backward && opts.CutPayloadsOver <= 0 {
		read.maxBytes = wholePageBytes
	}
	messages, err := c.readPage(ctx, stream, info, opts.FetchMethod, read)
	if err != nil {
		return nil, wrapErr(err)
	}
	bytes := 0
	for _, msg := range messages {
		bytes += msg.DataSize
	}
	page := &entities.MessagesResponse{Messages: messages, HasMore: read.enough(len(messages), bytes)}
	if page.HasMore {
		page.Messages = messages[:len(messages)-1]
		if last := page.Messages[len(page.Messages)-1].Sequence; read.backward {
			page.NextSeq = last - 1
		} else {
			page.NextSeq = last + 1
		}
	}

	// A forward page that starts later than asked may have lost its start while it was read.
	if from := max(opts.StartSeq, info.State.FirstSeq); !read.backward && opts.StartSeq > 0 &&
		(len(page.Messages) == 0 || page.Messages[0].Sequence > from) {
		if now, infoErr := stream.Info(ctx); infoErr == nil {
			info = now
		}
	}
	page.FirstSeq, page.NumDeleted = info.State.FirstSeq, info.State.NumDeleted
	return page, nil
}

// readPage reads the messages of a page in its direction.
func (c *Client) readPage(
	ctx context.Context,
	stream jetstream.Stream,
	info *jetstream.StreamInfo,
	fetchMethod string,
	read pageRead,
) (messages []*entities.Message, err error) {
	first, last := max(info.State.FirstSeq, 1), info.State.LastSeq
	if info.State.Msgs == 0 {
		return []*entities.Message{}, nil
	}
	switch {
	case !read.backward:
		read.from = max(read.from, first)
	case read.from == 0:
		read.from = last
	default:
		// Nothing is stored past last, so a later start reads the newest page.
		read.from = min(read.from, last)
	}
	err = readStored(info.Config, fetchMethod, func() (err error) {
		messages, err = c.pageViaConsumer(ctx, stream, info, read)
		return err
	}, func() (err error) {
		messages, err = c.pageByNumber(ctx, stream, info, read)
		return err
	})
	return messages, err
}

// allSubjects is filter, or "" when it takes every subject.
func allSubjects(filter string) string {
	if filter == everySubject {
		return ""
	}
	return filter
}

// GetMessage fetches a single message by sequence number.
func (c *Client) GetMessage(ctx context.Context, streamName string, sequence uint64) (*entities.Message, error) {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return nil, wrapErr(err)
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "get stream"))
	}

	msg, err := stream.GetMsg(ctx, sequence)
	if err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "get message"))
	}

	return toMessage(msg), nil
}

// GetNextMessage asks the server for the next message on each subject (next_by_subj) and keeps the earliest.
func (c *Client) GetNextMessage(ctx context.Context, streamName string, startSeq uint64, subjects []string) (*entities.Message, error) {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return nil, wrapErr(err)
	}
	for _, subject := range subjects {
		if err := validateNATSSubjectLength("subject", subject); err != nil {
			return nil, wrapErr(err)
		}
		if err := natssubject.ValidateSubjectPattern(subject); err != nil {
			return nil, wrapErr(err)
		}
	}
	if len(subjects) == 0 {
		subjects = []string{everySubject}
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return nil, wrapErr(err)
	}

	var next *jetstream.RawStreamMsg
	for _, subject := range subjects {
		msg, err := stream.GetMsg(ctx, startSeq, jetstream.WithGetMsgSubject(subject))
		if errors.Is(err, jetstream.ErrMsgNotFound) {
			continue
		}
		if err != nil {
			return nil, wrapErr(err)
		}
		if next == nil || msg.Sequence < next.Sequence {
			next = msg
		}
	}
	if next == nil {
		return nil, nil //nolint:nilnil // nil, nil means no message matches
	}
	return toMessage(next), nil
}

// Publish sends a core NATS message and flushes it.
func (c *Client) Publish(ctx context.Context, subject string, data []byte, headers map[string][]string) error {
	if err := validateNATSSubjectLength("subject", subject); err != nil {
		return wrapErr(err)
	}

	msg := &nats.Msg{Subject: subject, Data: data, Header: headers}

	ctx, cancel := corecontext.ApplyTimeout(ctx, c.defaultTimeout)
	defer cancel()

	before := c.conn.LastError()
	err := c.permWatch.Watch(ctx, []string{subject}, func(ctx context.Context) error {
		if err := c.conn.PublishMsg(msg); err != nil {
			return err
		}
		if err := c.conn.FlushWithContext(ctx); err != nil {
			return err
		}
		if last := c.conn.LastError(); last != nil && last != before { //nolint:errorlint // identity check
			if v, ok := parsePermissionViolation(last); ok && v.Operation == violatedPublish && v.Subject == subject {
				return last
			}
		}
		return nil
	})
	return wrapErr(err)
}

// PublishToStream publishes a message to a JetStream stream after checking that a stream captures subject. A user who
// may not look streams up publishes without the check.
func (c *Client) PublishToStream(
	ctx context.Context,
	subject string,
	data []byte,
	headers map[string][]string,
) (*entities.PubAck, error) {
	if err := validateNATSSubjectLength("subject", subject); err != nil {
		return nil, wrapErr(err)
	}
	if err := c.requireFeatures(ctx, headerFeatures(headers)...); err != nil {
		return nil, err
	}
	if _, err := c.jetStream.StreamNameBySubject(ctx, subject); err != nil && !publishDenied(err) {
		return nil, wrapErr(coreerrs.WrapOperation(err, "resolve stream for subject"))
	}

	msg := &nats.Msg{Subject: subject, Data: data, Header: headers}
	ack, err := c.jetStream.PublishMsg(ctx, msg)
	if err != nil {
		return nil, wrapErr(err)
	}

	return &entities.PubAck{
		Stream:    ack.Stream,
		Sequence:  ack.Sequence,
		Domain:    ack.Domain,
		Duplicate: ack.Duplicate,
		Value:     ack.Value,
	}, nil
}
