// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"fmt"
	"iter"
	"math"
	"slices"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-atlas-core/runtime/concurrency"

	"github.com/dmit-4884/natscope/internal/entities"
)

const (
	// laneFloor is the fewest messages a lane reads before it says that its part holds more than expected, laneSlack how
	// many times its share of the wanted ones. A read of many messages has more lanes than requests on their way, up to
	// laneQueue times as many, so that a cluster of messages does not wait for one lane.
	laneFloor = 8
	laneSlack = 2
	laneQueue = 4

	// minLanes is the fewest requests on their way at once. Two parts of a range are each narrower than the range, so a
	// read that narrows it comes to an end.
	minLanes = 2

	// jumpLanes is how many parts of a range are asked at once for the message before a gap.
	jumpLanes = 8
)

// numberReader reads a stream by sequence number, without a consumer. It only asks the server for the next message of its
// subjects at or after a sequence, and the server passes over a gap of any width within one request.
type numberReader struct {
	c      *Client
	stream jetstream.Stream
	filter string
	keep   func(msg *jetstream.RawStreamMsg) *entities.Message

	// first and last bound the stream. total is how many messages of the filter are between them, 0 when nobody knows.
	first, last uint64
	total       uint64

	// lanes is how many requests are on their way at once.
	lanes int
}

// readByNumber returns a reader of the messages of filter, "" for every subject.
func (c *Client) readByNumber(
	stream jetstream.Stream,
	info *jetstream.StreamInfo,
	filter string,
	keep func(msg *jetstream.RawStreamMsg) *entities.Message,
) *numberReader {
	state := info.State
	r := &numberReader{
		c: c, stream: stream, filter: filter, keep: keep, first: max(state.FirstSeq, 1), last: state.LastSeq,
		// Large messages come a few at a time, or they would share the link until each of them times out.
		lanes: max(min(optimalFetchConcurrency(), fetchSize(int(state.Msgs), int(state.Bytes))), minLanes),
	}
	if filter == "" {
		r.filter, r.total = everySubject, state.Msgs
	}
	return r
}

// pageByNumber reads a page by sequence number.
func (c *Client) pageByNumber(
	ctx context.Context,
	stream jetstream.Stream,
	info *jetstream.StreamInfo,
	read pageRead,
) ([]*entities.Message, error) {
	r := c.readByNumber(stream, info, read.filter, read.cut.stored)
	if read.backward {
		return r.backward(ctx, r.first, read.from, read.want, r.window(read.want))
	}
	batch := read.want
	if read.maxBytes > 0 {
		batch = min(batch, fetchSize(int(info.State.Msgs), int(info.State.Bytes)))
	}
	messages, bytes := make([]*entities.Message, 0, batch), 0
	for msg, err := range r.forward(ctx, read.from, math.MaxUint64, batch, read.want, r.window(batch)) {
		if err != nil {
			return nil, err
		}
		messages, bytes = append(messages, msg), bytes+msg.DataSize
		if read.enough(len(messages), bytes) {
			break
		}
	}
	return messages, nil
}

// forward yields up to limit messages from sequence from to sequence to, oldest first. It reads about batch at a time and
// expects as many in the first window sequences.
func (r *numberReader) forward(ctx context.Context, from, to uint64, batch, limit int, window uint64) iter.Seq2[*entities.Message, error] {
	return func(yield func(*entities.Message, error) bool) {
		yielded := 0
		// A filter may take rare messages only, so the first one is looked up.
		for jump := r.total == 0; from <= to; {
			if jump || from > r.last {
				next, err := r.next(ctx, from)
				if err != nil {
					yield(nil, err)
					return
				}
				if next == nil || next.Sequence > to {
					return
				}
				from = next.Sequence
				r.last = max(r.last, from)
			}
			end := min(r.last, to)
			if end-from >= window {
				end = from + window - 1
			}
			lanes, err := r.read(ctx, from, end, min(batch, limit-yielded))
			if err != nil {
				yield(nil, err)
				return
			}
			before := yielded
			for _, l := range lanes {
				for msg, err := range r.finish(ctx, l, batch, limit-yielded) {
					if !yield(msg, err) || err != nil {
						return
					}
					if yielded++; yielded == limit {
						return
					}
				}
			}
			jump = yielded == before
			if !jump {
				window = r.nextWindow(end-from+1, yielded-before, min(batch, limit-yielded))
			}
			from = end + 1
		}
	}
}

// finish yields the messages of a lane and those it left unread.
func (r *numberReader) finish(ctx context.Context, l lane, batch, limit int) iter.Seq2[*entities.Message, error] {
	return func(yield func(*entities.Message, error) bool) {
		for _, msg := range l.messages {
			if !yield(msg, nil) {
				return
			}
		}
		if left := limit - len(l.messages); l.unfinished && left > 0 {
			r.forward(ctx, l.next, l.to, batch, left, l.window(min(batch, left)))(yield)
		}
	}
}

// backward returns up to want messages from sequence end down to sequence first, newest first. It expects as many in the
// last window sequences.
func (r *numberReader) backward(ctx context.Context, first, end uint64, want int, window uint64) ([]*entities.Message, error) {
	messages := make([]*entities.Message, 0, want)
	for end >= first && len(messages) < want {
		start := first
		if end-start >= window {
			start = end - window + 1
		}
		before := len(messages)
		lanes, err := r.read(ctx, start, end, want-before)
		if err != nil {
			return nil, err
		}
		for _, l := range slices.Backward(lanes) {
			if left := want - len(messages); l.unfinished && left > 0 {
				// What the lane has not read is newer than what it has.
				newer, readErr := r.backward(ctx, l.next, l.to, left, l.window(left))
				if readErr != nil {
					return nil, readErr
				}
				messages = append(messages, newer...)
			}
			slices.Reverse(l.messages)
			messages = append(messages, l.messages[:min(len(l.messages), want-len(messages))]...)
		}
		switch found := len(messages) - before; {
		case r.total > 0 && uint64(len(messages)) == r.total:
			return messages, nil
		case found == 0:
			if end, err = r.newestUpTo(ctx, first, start-1); err != nil {
				return nil, err
			}
			// The next gap may be as wide as this one.
			window = max(window, start-1-end)
		default:
			end = start - 1
			window = r.nextWindow(window, found, want-len(messages))
		}
	}
	return messages, nil
}

// newestUpTo finds the last message from sequence first to sequence end, 0 when there is none. Every round narrows the range to one part of
// it, so the number of requests grows with the logarithm of the gap.
func (r *numberReader) newestUpTo(ctx context.Context, first, end uint64) (uint64, error) {
	newest := uint64(0)
	for start := first; start <= end; {
		lanes, err := r.readLanes(ctx, start, end, jumpLanes, 1)
		if err != nil {
			return 0, err
		}
		at := len(lanes) - 1
		for at >= 0 && len(lanes[at].messages) == 0 {
			at--
		}
		if at < 0 {
			break
		}
		newest = lanes[at].messages[0].Sequence
		start, end = newest+1, lanes[at].to
	}
	return newest, nil
}

func (r *numberReader) span() uint64 {
	return r.last - min(r.first, r.last) + 1
}

// window is how many sequences should hold the wanted messages; without a total the stream may hold no others.
func (r *numberReader) window(wanted int) uint64 {
	if r.total == 0 {
		return min(uint64(wanted), r.span())
	}
	return scaledWindow(r.span(), r.total, uint64(wanted), r.span())
}

// nextWindow is how many sequences should hold the wanted messages after a window of width held found of them. No fewer
// than there are lanes, as those take the time of one.
func (r *numberReader) nextWindow(width uint64, found, wanted int) uint64 {
	return max(scaledWindow(width, uint64(found), uint64(max(wanted, 1)), r.span()), uint64(r.lanes))
}

// lane is a part of a range that is read from its first sequence on, one message after another.
type lane struct {
	from, to uint64
	messages []*entities.Message
	// next is where an unfinished lane stopped: there may be more messages from there on.
	next       uint64
	unfinished bool
}

// window is how many of the sequences an unfinished lane left should hold the wanted messages, if they go on as they
// began.
func (l lane) window(wanted int) uint64 {
	left := l.to - l.next + 1
	return min(max(scaledWindow(l.next-l.from, uint64(len(l.messages)), uint64(wanted), left), laneFloor*minLanes), left)
}

// read reads the messages from start to end, where the wanted ones are expected. Lanes that find more than their share
// stay unfinished.
func (r *numberReader) read(ctx context.Context, start, end uint64, wanted int) ([]lane, error) {
	count := min(max(wanted*laneSlack/laneFloor, r.lanes), r.lanes*laneQueue)
	return r.readLanes(ctx, start, end, count, max(wanted*laneSlack/count, laneFloor))
}

// readLanes reads the messages from start to end in up to count lanes, no more than most in each.
func (r *numberReader) readLanes(ctx context.Context, start, end uint64, count, most int) ([]lane, error) {
	span := end - start + 1
	parts := make([]lane, min(uint64(count), span))
	width, wider := span/uint64(len(parts)), span%uint64(len(parts))
	for i := range parts {
		parts[i] = lane{from: start, to: start + width - 1}
		if uint64(i) < wider {
			parts[i].to++
		}
		start = parts[i].to + 1
	}
	lanes, err := concurrency.ProcessCollect(ctx, parts, func(ctx context.Context, l lane) (lane, error) {
		for seq := l.from; seq <= l.to; {
			if len(l.messages) == most {
				l.next, l.unfinished = seq, true
				break
			}
			msg, err := r.next(ctx, seq)
			if err != nil {
				return l, err
			}
			if msg == nil || msg.Sequence > l.to {
				break
			}
			l.messages = append(l.messages, r.keep(msg))
			seq = msg.Sequence + 1
		}
		return l, nil
	}, concurrency.WithConcurrency[lane](min(len(parts), r.lanes)), concurrency.WithStopOnError[lane]())
	if err != nil {
		return nil, wrapErr(err)
	}
	return lanes, nil
}

// next asks for the first message at or after seq, nil when there is none.
func (r *numberReader) next(ctx context.Context, seq uint64) (*jetstream.RawStreamMsg, error) {
	msg, err := r.c.getMsgWithRetry(ctx, r.stream, seq, jetstream.WithGetMsgSubject(r.filter))
	switch {
	case errors.Is(err, jetstream.ErrMsgNotFound):
		return nil, nil //nolint:nilnil // nil, nil means that no message follows
	case err != nil:
		return nil, err
	case msg.Sequence < seq:
		return nil, fmt.Errorf("the server answered with message %d for a read from %d", msg.Sequence, seq)
	default:
		return msg, nil
	}
}
