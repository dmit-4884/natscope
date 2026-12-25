// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/entities"
)

const (
	// numberPoll is how often a stream is asked for new messages when nothing says that there are some.
	numberPoll = time.Second

	// numberBatch is how many sequences are read at once.
	numberBatch = 200

	// numberPollFirst is the wait before the stream is asked again about a message that was published but is not stored
	// yet; it doubles up to numberPoll.
	numberPollFirst = 20 * time.Millisecond

	// copyLifetime is how long a copy waits for its message to show in the stream. The stream refuses some messages,
	// such as duplicates, and those never do.
	copyLifetime = 2 * time.Second

	// copyGrace is the wait for the copies of missing messages: they travel beside the answers of the stream.
	copyGrace = 25 * time.Millisecond

	// maxCopyBytes bounds the copies kept, copyOverhead is what one takes besides its payload.
	maxCopyBytes = 32 << 20
	copyOverhead = 512
)

// byNumber reads every message by its sequence. A message that a consumer finished before it could be read comes from
// core NATS instead, where the subjects of the stream are listened on: without a sequence, since only the stream knows it.
func (f *follower) byNumber(ctx context.Context) error {
	shelf := &copyShelf{wake: make(chan struct{}, 1)}
	defer shelf.listen(ctx, f.c, nil)

	poll := time.NewTimer(0)
	defer poll.Stop()
	for wait := numberPollFirst; ; wait = min(wait*2, numberPoll) { //nolint:mnd // doubles
		if !shelf.waiting() {
			wait = numberPoll
		}
		asked := time.Now()
		info, err := f.stream.Info(ctx)
		if err == nil {
			err = f.readTo(ctx, info, shelf)
		}
		if err == nil {
			f.failures, f.seen = 0, asked
			shelf.listen(ctx, f.c, info.Config.Subjects)
			shelf.expire(asked.Add(-copyLifetime))
		} else if err = f.goOn(ctx, err); err != nil {
			return err
		}

		poll.Reset(wait)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-shelf.wake:
			wait = numberPollFirst / 2 //nolint:mnd // the loop doubles it
		case <-poll.C:
		}
	}
}

// readTo reads up to the last message info shows.
func (f *follower) readTo(ctx context.Context, info *jetstream.StreamInfo, shelf *copyShelf) error {
	graceGiven := false
	if first := info.State.FirstSeq; f.next < first && !f.countsAnew(info) {
		graceGiven = true
		time.Sleep(copyGrace)
		if err := f.passOn(nil, shelf, first-1); err != nil {
			return err
		}
	}
	if err := f.goOnIn(ctx, info); err != nil {
		return err
	}
	for last := info.State.LastSeq; f.next <= last; {
		end := min(last, f.next+numberBatch-1)
		seqs := make([]uint64, 0, end-f.next+1)
		for seq := f.next; seq <= end; seq++ {
			seqs = append(seqs, seq)
		}
		found, err := f.c.fetchMessagesParallel(ctx, f.stream, seqs)
		if err != nil {
			return err
		}
		if ctxErr := ctx.Err(); ctxErr != nil {
			return ctxErr
		}
		if len(found) < len(seqs) && !graceGiven {
			graceGiven = true
			time.Sleep(copyGrace)
		}
		if len(found) == 0 && !shelf.waiting() {
			if end, err = f.lastMissing(ctx, end, last); err != nil {
				return err
			}
		}
		if err := f.passOn(found, shelf, end); err != nil {
			return err
		}
	}
	return nil
}

// lastMissing finds where a run of missing messages that reaches end stops, no further than last.
func (f *follower) lastMissing(ctx context.Context, end, last uint64) (uint64, error) {
	next, err := f.c.getMsgWithRetry(ctx, f.stream, end+1, jetstream.WithGetMsgSubject(everySubject))
	switch {
	case errors.Is(err, jetstream.ErrMsgNotFound):
		return last, nil
	case err != nil:
		return 0, err
	default:
		return max(end, min(last, next.Sequence-1)), nil
	}
}

// passOn yields the messages found from next to end, and for each missing one its copy or else a gap.
func (f *follower) passOn(found map[uint64]*jetstream.RawStreamMsg, shelf *copyShelf, end uint64) error {
	for seq := f.next; seq <= end && len(found) > 0; seq++ {
		if msg := found[seq]; msg != nil {
			shelf.claim(msg.Subject, msg.Data)
		}
	}
	gapFrom := uint64(0)
	closeGap := func(to uint64) error {
		if gapFrom == 0 {
			return nil
		}
		gap := f.gap(entities.LiveGapRemoved, gapFrom, to, f.countable(to-gapFrom+1))
		gapFrom = 0
		return f.emitGaps([]entities.LiveGap{gap})
	}
	for f.next <= end {
		seq := f.next
		msg := messageOf(f.name, found[seq])
		if msg == nil {
			msg = shelf.oldest(time.Now())
		}
		if msg == nil && len(found) == 0 {
			// Only copies could fill the rest, and there are none.
			if gapFrom == 0 {
				gapFrom = seq
			}
			f.next = end + 1
			break
		}
		if msg == nil {
			if gapFrom == 0 {
				gapFrom = seq
			}
			f.next++
			continue
		}
		if err := closeGap(seq - 1); err != nil {
			return err
		}
		f.next++
		if !f.matches(msg.Subject) {
			continue
		}
		msg.Stream = f.name
		if err := f.emit(entities.FollowEvent{Message: msg}); err != nil {
			return err
		}
	}
	return closeGap(end)
}

func messageOf(streamName string, raw *jetstream.RawStreamMsg) *entities.NatsMessage {
	if raw == nil {
		return nil
	}
	seq := raw.Sequence
	return &entities.NatsMessage{
		Subject: raw.Subject, Data: raw.Data, Header: raw.Header, Sequence: &seq, Stream: streamName, Timestamp: raw.Time,
	}
}

// copyShelf holds the messages seen on the subjects of a stream until they are found in the stream.
type copyShelf struct {
	// wake gets a value when a message was published.
	wake chan struct{}

	mu     sync.Mutex
	copies []*entities.NatsMessage
	bytes  int

	subjects      []string
	subscriptions []entities.Subscription
}

// listen subscribes to subjects instead of the ones before; nil ends listening. The copies are a help only, so a
// refused subscription is no error.
func (s *copyShelf) listen(ctx context.Context, c *Client, subjects []string) {
	if slices.Equal(s.subjects, subjects) {
		return
	}
	old := s.subscriptions
	s.subjects, s.subscriptions = slices.Clone(subjects), nil
	for _, subscription := range old {
		_ = subscription.Unsubscribe() //nolint:errcheck // the connection is gone
	}
	for _, subject := range subjects {
		if subscription, err := c.Subscribe(ctx, subject, s.add, nil); err == nil {
			s.subscriptions = append(s.subscriptions, subscription)
		}
	}
}

func (s *copyShelf) add(msg *entities.NatsMessage) {
	s.mu.Lock()
	if size := len(msg.Data) + copyOverhead; s.bytes+size <= maxCopyBytes {
		s.bytes += size
		s.copies = append(s.copies, msg)
	}
	s.mu.Unlock()
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *copyShelf) dropLocked(at int) {
	s.bytes -= len(s.copies[at].Data) + copyOverhead
	if at == 0 {
		s.copies[0] = nil
		s.copies = s.copies[1:]
		return
	}
	s.copies = slices.Delete(s.copies, at, at+1)
}

func (s *copyShelf) waiting() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.copies) > 0
}

// claim drops the copy of a message found in the stream.
func (s *copyShelf) claim(subject string, data []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	at := slices.IndexFunc(s.copies, func(m *entities.NatsMessage) bool { return m.Subject == subject && bytes.Equal(m.Data, data) })
	if at >= 0 {
		s.dropLocked(at)
	}
}

// oldest takes the oldest copy that arrived before t; nil without one.
func (s *copyShelf) oldest(t time.Time) *entities.NatsMessage {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.copies) == 0 || !s.copies[0].Timestamp.Before(t) {
		return nil
	}
	msg := s.copies[0]
	s.dropLocked(0)
	return msg
}

// expire drops the copies that arrived before t.
func (s *copyShelf) expire(t time.Time) {
	for s.oldest(t) != nil {
	}
}
