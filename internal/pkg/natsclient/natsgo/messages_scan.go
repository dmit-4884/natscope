// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"iter"
	"math"
	"strconv"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// Consumer scans pull adaptive batches of about scanFetchBytes, waiting up to scanFetchWait for each; a pull that
// keeps coming back empty while the consumer still has messages ends the scan with an error after scanEmptyFetches.
// Deliveries lost on a slow link are read again with twice the wait, up to scanFetchWaitMax.
const (
	scanFetchFirst   = 32
	scanFetchMax     = 256
	scanFetchBytes   = 8 << 20
	scanFetchWait    = 5 * time.Second
	scanFetchWaitMax = 4 * scanFetchWait
	scanEmptyFetches = 3
)

// scanNumberBatch is how many messages a scan by number reads per parallel round, unless they are large.
const scanNumberBatch = 200

// directReadHeaders are the headers the server appends to a single direct read; they describe the read, and come
// after any value of the same name the message itself carries.
var directReadHeaders = []string{jetstream.StreamHeader, jetstream.SubjectHeader, jetstream.SequenceHeader, jetstream.TimeStampHeaer}

// fromDirectRead takes the sequence, subject and time of a direct read from the values the server appended and drops
// those values, keeping the ones stored with the message.
func fromDirectRead(stream jetstream.Stream, msg *jetstream.RawStreamMsg) *jetstream.RawStreamMsg {
	info := stream.CachedInfo()
	if msg == nil || info == nil || !info.Config.AllowDirect {
		return msg
	}
	read := make(map[string]string, len(directReadHeaders))
	for _, key := range directReadHeaders {
		values := msg.Header.Values(key)
		if len(values) == 0 {
			continue
		}
		read[key] = values[len(values)-1]
		if len(values) == 1 {
			msg.Header.Del(key)
		} else {
			msg.Header[key] = values[:len(values)-1]
		}
	}
	if seq, err := strconv.ParseUint(read[jetstream.SequenceHeader], 10, 64); err == nil {
		msg.Sequence = seq
	}
	if subject := read[jetstream.SubjectHeader]; subject != "" {
		msg.Subject = subject
	}
	if at, err := time.Parse(time.RFC3339Nano, read[jetstream.TimeStampHeaer]); err == nil {
		msg.Time = at
	}
	return msg
}

// ScanMessages reads the stored messages from opts.FromSeq to opts.ToSeq oldest first, through a short-lived consumer or
// by number. Stopping the iteration releases the consumer.
func (c *Client) ScanMessages(ctx context.Context, streamName string, opts entities.ScanOptions) iter.Seq2[*entities.Message, error] {
	return func(yield func(*entities.Message, error) bool) {
		if err := validateNATSNameLength("stream name", streamName); err != nil {
			yield(nil, wrapErr(err))
			return
		}
		if err := validateNATSSubjectLength("subject filter", opts.SubjectFilter); err != nil {
			yield(nil, wrapErr(err))
			return
		}
		if opts.FromSeq == 0 || opts.ToSeq < opts.FromSeq {
			return
		}

		stream, err := c.jetStream.Stream(ctx, streamName)
		if err != nil {
			yield(nil, wrapErr(err))
			return
		}

		info := stream.CachedInfo()
		stopped := false
		take := func(msg *entities.Message) bool {
			opts.FromSeq = msg.Sequence + 1
			stopped = !yield(msg, nil)
			return !stopped
		}
		err = readStored(info.Config, opts.FetchMethod, func() error {
			return c.scanViaConsumer(ctx, stream, opts, take)
		}, func() error {
			return c.scanByNumber(ctx, stream, info, opts, take)
		})
		if err != nil && !stopped {
			yield(nil, wrapErr(err))
		}
	}
}

// scanViaConsumer reads the range through ephemeral consumers that the server filters by subject. A delivery that
// never reached this client shows as a gap in the consumer sequence; the scan then starts a new consumer after the
// last message it did receive, so a slow link costs time, never messages.
func (c *Client) scanViaConsumer(ctx context.Context, stream jetstream.Stream, opts entities.ScanOptions, take func(*entities.Message) bool) error {
	wait := scanFetchWait
	for from := opts.FromSeq; from <= opts.ToSeq; {
		next, ok, err := c.scanConsumerFrom(ctx, stream, opts, from, wait, take)
		if err != nil || !ok {
			return err
		}
		if next == from {
			if wait >= scanFetchWaitMax {
				return fmt.Errorf("%w: message %d does not arrive within %s on this link", errs.ErrNATSTimeout, from, wait)
			}
			wait *= 2
		}
		from = next
	}
	return nil
}

// scanConsumerFrom reads from seq through one consumer, waiting up to wait for each pull; ok with the next sequence
// to read means the consumer lost a delivery and the scan should go on with a new one.
func (c *Client) scanConsumerFrom(
	ctx context.Context,
	stream jetstream.Stream,
	opts entities.ScanOptions,
	from uint64,
	wait time.Duration,
	take func(*entities.Message) bool,
) (next uint64, ok bool, err error) {
	consumer, release, err := c.readConsumer(ctx, stream, browseConsumer(opts.SubjectFilter, from))
	if err != nil {
		return 0, false, err
	}
	defer release()
	if info := consumer.CachedInfo(); info != nil && info.NumPending == 0 {
		return 0, false, nil
	}

	var lastConsumerSeq, lastStreamSeq uint64
	resume := func() uint64 {
		if lastStreamSeq == 0 {
			return from
		}
		return lastStreamSeq + 1
	}
	var bytesRead, msgsRead int
	batchSize, empty := scanFetchFirst, 0
	for {
		batch, err := c.fetchPull(ctx, consumer, batchSize, wait)
		if err != nil {
			return 0, false, err
		}
		got := 0
		for msg := range batch.All() {
			got++
			meta, metaErr := msg.Metadata()
			if metaErr != nil || meta == nil {
				continue
			}
			if meta.Sequence.Consumer != lastConsumerSeq+1 {
				return resume(), true, nil
			}
			lastConsumerSeq, lastStreamSeq = meta.Sequence.Consumer, meta.Sequence.Stream
			if meta.Sequence.Stream > opts.ToSeq {
				return 0, false, nil
			}
			if !take(scannedMessage(meta.Sequence.Stream, msg.Subject(), meta.Timestamp, msg.Data(), msg.Headers())) {
				return 0, false, nil
			}
			if meta.Sequence.Stream == opts.ToSeq || meta.NumPending == 0 {
				return 0, false, nil
			}
			msgsRead++
			bytesRead += len(msg.Data())
		}
		if batchErr := batch.Error(); batchErr != nil && !coreerrs.IsContextDeadlineExceeded(batchErr) &&
			!errors.Is(batchErr, nats.ErrTimeout) {
			return 0, false, batchErr
		}
		if err := ctx.Err(); err != nil {
			return 0, false, err
		}
		if got > 0 {
			empty = 0
			if msgsRead > 0 {
				batchSize = fetchSize(msgsRead, bytesRead)
			}
			continue
		}
		lost, done := drained(ctx, consumer, lastConsumerSeq)
		if lost {
			return resume(), true, nil
		}
		if done {
			return 0, false, nil
		}
		if empty++; empty >= scanEmptyFetches {
			return 0, false, c.silentConsumer(wait)
		}
	}
}

// fetchSize is how many messages to pull next, for about scanFetchBytes, after msgs messages of bytes in total.
func fetchSize(msgs, bytes int) int {
	return min(scanFetchMax, max(1, scanFetchBytes/max(1, bytes/max(1, msgs))))
}

// scanByNumber reads the range with single-message reads, about scanFetchBytes at a time.
func (c *Client) scanByNumber(
	ctx context.Context,
	stream jetstream.Stream,
	info *jetstream.StreamInfo,
	opts entities.ScanOptions,
	take func(*entities.Message) bool,
) error {
	r := c.readByNumber(stream, info, allSubjects(opts.SubjectFilter), toMessage)
	batch := min(scanNumberBatch, fetchSize(int(info.State.Msgs), int(info.State.Bytes)))
	for msg, err := range r.forward(ctx, max(opts.FromSeq, r.first), opts.ToSeq, batch, math.MaxInt, r.window(batch)) {
		if err != nil {
			return err
		}
		if !take(msg) {
			return nil
		}
	}
	return nil
}

// scannedMessage builds the entity a scan yields from a delivered consumer message.
func scannedMessage(seq uint64, subject string, at time.Time, data []byte, header nats.Header) *entities.Message {
	return &entities.Message{
		Sequence:    seq,
		Subject:     subject,
		Timestamp:   at,
		DataBase64:  base64.StdEncoding.EncodeToString(data),
		DataSize:    len(data),
		ContentType: entities.DetectContentType(data),
		Headers:     header,
	}
}

// payloadCut shortens the payloads longer than over to their first bytes; the zero value keeps every payload whole. A
// message says that it was cut, and keeps the size and the content type of the whole payload.
type payloadCut struct {
	over int64
	to   int
}

func (p payloadCut) message(seq uint64, subject string, at time.Time, data []byte, header nats.Header) *entities.Message {
	if p.over <= 0 || int64(len(data)) <= p.over {
		return scannedMessage(seq, subject, at, data, header)
	}
	// Without a part of a base64 group the text needs no padding.
	kept := max(p.to/base64Group, 1) * base64Group
	msg := scannedMessage(seq, subject, at, data[:min(kept, len(data))], header)
	msg.DataSize, msg.ContentType, msg.Truncated = len(data), entities.DetectContentType(data), true
	return msg
}

// base64Group is how many bytes one group of base64 characters holds.
const base64Group = 3

func (p payloadCut) stored(msg *jetstream.RawStreamMsg) *entities.Message {
	return p.message(msg.Sequence, msg.Subject, msg.Time, msg.Data, msg.Header)
}

// SeqAtTime returns the first sequence stored at or after t, or the last sequence plus one when none is.
func (c *Client) SeqAtTime(ctx context.Context, streamName, fetchMethod string, t time.Time) (uint64, error) {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return 0, wrapErr(err)
	}
	return c.resolveSeqByTime(ctx, streamName, fetchMethod, t)
}
