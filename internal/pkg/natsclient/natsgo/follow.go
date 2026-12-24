// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"iter"
	"maps"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

const (
	// followWait is how long one pull waits for a message. A pull that a lost connection took with it holds the messages
	// back for that long.
	followWait = 2 * time.Second

	// followRetryDelay is the wait before following goes on after an error, followRetries how many errors in a row it
	// takes, and followTimeouts how many when the server kept silent for long each time.
	followRetryDelay = 250 * time.Millisecond
	followRetries    = 4
	followTimeouts   = 1
)

// errFollowStopped means the caller stopped the iteration.
var errFollowStopped = errors.New("the caller stopped following")

// FollowStream yields the messages of a stream from opts.FromSequence on, goes on with every message stored later, and
// yields a gap wherever it cannot give a message. The first event tells where it starts. It reads as fast as the caller
// takes the messages and loses none in between, across reconnects too; it ends with ctx or with an error.
//
// A limits stream is read through an ordered consumer: short-lived, without acks, made anew after the last message
// received once a delivery is missing. On the other retentions every consumer has a say in what the stream keeps, so
// there the messages are read by their sequence, and no consumer of the stream notices. So are those of a stream with a
// limited number of consumers, where one more would take the place of another.
func (c *Client) FollowStream(ctx context.Context, streamName string, opts entities.FollowOptions) iter.Seq2[entities.FollowEvent, error] {
	return func(yield func(entities.FollowEvent, error) bool) {
		if err := validateNATSNameLength("stream name", streamName); err != nil {
			yield(entities.FollowEvent{}, wrapErr(err))
			return
		}
		if err := validateNATSSubjectLength("subject filter", opts.SubjectFilter); err != nil {
			yield(entities.FollowEvent{}, wrapErr(err))
			return
		}
		if opts.SubjectFilter == ">" {
			opts.SubjectFilter = ""
		}
		f := &follower{c: c, name: streamName, opts: opts, next: opts.FromSequence, created: opts.StreamCreatedAt, seen: opts.SeenAt, yield: yield}
		if err := f.run(ctx); err != nil && !errors.Is(err, errFollowStopped) && ctx.Err() == nil {
			yield(entities.FollowEvent{}, wrapErr(err))
		}
	}
}

// follower is one run of FollowStream.
type follower struct {
	c      *Client
	name   string
	opts   entities.FollowOptions
	yield  func(entities.FollowEvent, error) bool
	stream jetstream.Stream

	// next is the first sequence not dealt with yet, in the stream created at created and last seen at seen.
	next    uint64
	created time.Time
	seen    time.Time

	// failures counts the errors since the last success.
	failures int
}

// emit yields event as the state at next, which the caller has moved already.
func (f *follower) emit(event entities.FollowEvent) error {
	event.Sequence = f.next - 1
	if !f.yield(event, nil) {
		return errFollowStopped
	}
	return nil
}

func (f *follower) emitGaps(gaps []entities.LiveGap) error {
	for _, gap := range gaps {
		if err := f.emit(entities.FollowEvent{Gap: &gap}); err != nil {
			return err
		}
	}
	return nil
}

func (f *follower) run(ctx context.Context) error {
	stream, err := f.c.jetStream.Stream(ctx, f.name)
	if err != nil {
		return err
	}
	f.stream = stream
	info := stream.CachedInfo()
	byNumber := f.opts.WithoutConsumer || info.Config.Retention != jetstream.LimitsPolicy || info.Config.MaxConsumers > 0

	gaps, err := f.locate(ctx, info)
	if err != nil {
		return err
	}
	passed, err := f.passOver(ctx, info, byNumber)
	if err != nil {
		return err
	}
	if passed != nil {
		gaps = append(gaps, *passed)
	}
	if err := f.emitStarted(); err != nil {
		return err
	}
	if err := f.emitGaps(gaps); err != nil {
		return err
	}
	if byNumber {
		return f.byNumber(ctx)
	}
	return f.byConsumer(ctx)
}

func (f *follower) emitStarted() error {
	created, seen := f.created, f.seen
	return f.emit(entities.FollowEvent{Started: &entities.LiveStarted{NextSequence: f.next, StreamCreatedAt: &created, SeenAt: &seen}})
}

// goOnIn goes on in the stream as info shows it now, and says so when it counts anew.
func (f *follower) goOnIn(ctx context.Context, info *jetstream.StreamInfo) error {
	anew := f.countsAnew(info)
	gaps, err := f.locate(ctx, info)
	if err != nil {
		return err
	}
	if err := f.emitGaps(gaps); err != nil {
		return err
	}
	if anew {
		return f.emitStarted()
	}
	return nil
}

// locate moves next to the first sequence there is to read in the stream as info shows it, and tells what is missing
// before it.
func (f *follower) locate(ctx context.Context, info *jetstream.StreamInfo) ([]entities.LiveGap, error) {
	first, last := max(info.State.FirstSeq, 1), info.State.LastSeq
	var gaps []entities.LiveGap
	switch {
	case f.next == 0:
		f.next = last + 1
	case f.countsAnew(info):
		next, err := f.firstNew(ctx, info)
		if err != nil {
			return nil, err
		}
		gaps = append(gaps, entities.LiveGap{Reason: entities.LiveGapRecreated})
		f.next = next
	case f.next < first:
		// The messages may have been of other subjects than the filter takes.
		gaps = append(gaps, f.gap(entities.LiveGapRemoved, f.next, first-1, f.countable(first-f.next)))
		f.next = first
	}
	f.created, f.seen = info.Created, time.Now()
	return gaps, nil
}

// clockSkew is how far the clocks of natscope and the server may be apart.
const clockSkew = 2 * time.Second

// firstNew finds where to start in another stream than the one read so far. One created in its place holds only messages
// from after that was last seen. The stream of another server may hold old ones, which nobody waits for in a live view.
func (f *follower) firstNew(ctx context.Context, info *jetstream.StreamInfo) (uint64, error) {
	first, last := max(info.State.FirstSeq, 1), info.State.LastSeq
	since := f.seen.Add(-clockSkew)
	switch {
	case f.seen.IsZero(), !info.State.FirstTime.Before(since):
		return first, nil
	case info.State.LastTime.Before(since):
		return last + 1, nil
	default:
		return f.c.resolveSeqByTime(ctx, f.name, "", since)
	}
}

// countsAnew reports whether next is not a sequence of the stream that info shows: the stream was created again, or lost
// its messages with its counter.
func (f *follower) countsAnew(info *jetstream.StreamInfo) bool {
	return (!f.created.IsZero() && !f.created.Equal(info.Created)) || f.next > info.State.LastSeq+1
}

// countable is count, or 0 for unknown when a filter may not have taken the messages.
func (f *follower) countable(count uint64) uint64 {
	if f.opts.SubjectFilter != "" {
		return 0
	}
	return count
}

func (f *follower) gap(reason entities.LiveGapReason, from, to, count uint64) entities.LiveGap {
	return entities.LiveGap{Reason: reason, Count: count, FromSequence: from, ToSequence: to}
}

// passOver skips the oldest messages of a backlog above the limit of the options.
func (f *follower) passOver(ctx context.Context, info *jetstream.StreamInfo, byNumber bool) (*entities.LiveGap, error) {
	last, limit := info.State.LastSeq, f.opts.MaxBacklog
	if limit == 0 || f.next > last || last-f.next < limit {
		return nil, nil //nolint:nilnil // nothing to pass over
	}
	from := f.next
	if byNumber {
		f.next = last - limit + 1
		gap := f.gap(entities.LiveGapBacklog, from, f.next-1, f.countable(f.next-from))
		return &gap, nil
	}

	pending, err := f.c.pendingFrom(ctx, f.stream, f.opts.SubjectFilter, from)
	if err != nil {
		return nil, err
	}
	if pending <= limit {
		return nil, nil //nolint:nilnil // nothing to pass over
	}
	start := last - limit + 1
	if f.opts.SubjectFilter != "" {
		start, _, err = f.c.filteredBackwardStart(ctx, f.stream, info, f.opts.SubjectFilter, last, int(limit/backwardFilterSlack))
		if err != nil {
			return nil, err
		}
		start = max(start, from)
	}
	left, err := f.c.pendingFrom(ctx, f.stream, f.opts.SubjectFilter, start)
	if err != nil {
		return nil, err
	}
	if start == from || left >= pending {
		return nil, nil //nolint:nilnil // nothing to pass over
	}
	f.next = start
	gap := f.gap(entities.LiveGapBacklog, from, start-1, pending-left)
	return &gap, nil
}

// goOn decides what an error of a read means: nil to read again after a while, or the error that ends the following.
// While the client reconnects, the reads just wait for it.
func (f *follower) goOn(ctx context.Context, err error) error {
	if errors.Is(err, errFollowStopped) || ctx.Err() != nil {
		return err
	}
	err = wrapErr(err)
	if errors.Is(err, errs.ErrNATSPermissionViolation) || errors.Is(err, errs.ErrStreamNotFound) || errors.Is(err, errs.ErrNATSInvalidArgument) {
		return err
	}
	if f.c.IsConnected() {
		allowed := followRetries
		if errors.Is(err, errs.ErrNATSTimeout) {
			allowed = followTimeouts
		}
		if f.failures++; f.failures > allowed {
			return err
		}
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(followRetryDelay):
		return nil
	}
}

// byConsumer reads through one consumer after another; each starts at the first message not received yet.
func (f *follower) byConsumer(ctx context.Context) error {
	for {
		if err := f.readConsumer(ctx); err != nil {
			if err = f.goOn(ctx, err); err != nil {
				return err
			}
		}
		info, err := f.stream.Info(ctx)
		if err != nil {
			if err = f.goOn(ctx, err); err != nil {
				return err
			}
			continue
		}
		if err := f.goOnIn(ctx, info); err != nil {
			return err
		}
	}
}

// readConsumer reads from next through one consumer. It returns nil when a delivery never arrived.
func (f *follower) readConsumer(ctx context.Context) error {
	name := liveConsumerPrefix + nats.NewInbox()[7:]
	consumer, release, err := f.c.readConsumer(ctx, f.stream, jetstream.ConsumerConfig{
		Name:              name,
		DeliverPolicy:     jetstream.DeliverByStartSequencePolicy,
		OptStartSeq:       f.next,
		FilterSubject:     f.opts.SubjectFilter,
		AckPolicy:         jetstream.AckNonePolicy,
		InactiveThreshold: ephemeralConsumerInactiveThreshold,
		MemoryStorage:     true,
	})
	if err != nil {
		return anyConsumer(err, name)
	}
	defer release()
	f.c.followed.Store(name, f.name)
	defer f.c.followed.Delete(name)

	var received uint64
	var bytesRead, msgsRead int
	for size := scanFetchFirst; ; {
		batch, err := f.c.fetchPull(ctx, consumer, size, followWait)
		if err != nil {
			return anyConsumer(err, name)
		}
		got := 0
		for msg := range batch.All() {
			meta, metaErr := msg.Metadata()
			if metaErr != nil {
				return metaErr
			}
			if meta.Sequence.Consumer != received+1 {
				return nil
			}
			received++
			got++
			if err = f.take(meta, msg); err != nil {
				return err
			}
			msgsRead++
			bytesRead += len(msg.Data())
		}
		if batchErr := batch.Error(); batchErr != nil && !coreerrs.IsContextDeadlineExceeded(batchErr) && !errors.Is(batchErr, nats.ErrTimeout) {
			return batchErr
		}
		if got > 0 {
			f.failures, f.seen = 0, time.Now()
			size = fetchSize(msgsRead, bytesRead)
			continue
		}
		lost, err := f.lostDelivery(ctx, consumer, received)
		if err != nil {
			return err
		}
		if lost {
			return nil
		}
		f.failures, f.seen = 0, time.Now()
	}
}

// anyConsumer names the missing right for every consumer of the stream, as the name of this one is made up.
func anyConsumer(err error, name string) error {
	err = wrapErr(err)
	denied, ok := errors.AsType[*errs.NATSPermissionError](err)
	if !ok {
		return err
	}
	if before, _, found := strings.Cut(denied.Subject, name); found {
		general := *denied
		general.Subject = before + ">"
		return &general
	}
	return err
}

// withoutFollowers takes the consumers FollowStream reads through off the count of the consumers of a stream: like in the
// list of consumers, they are none of the user's.
func (c *Client) withoutFollowers(info *entities.StreamInfo) *entities.StreamInfo {
	if info.State == nil {
		return info
	}
	c.followed.Range(func(_, stream any) bool {
		if stream == info.Config.Name && info.State.Consumers > 0 {
			info.State.Consumers--
		}
		return true
	})
	return info
}

func (f *follower) take(meta *jetstream.MsgMetadata, msg jetstream.Msg) error {
	seq := meta.Sequence.Stream
	if from := f.next; seq > from && f.opts.SubjectFilter == "" {
		f.next = seq
		if err := f.emitGaps([]entities.LiveGap{f.gap(entities.LiveGapRemoved, from, seq-1, seq-from)}); err != nil {
			return err
		}
	}
	f.next = seq + 1
	return f.emit(entities.FollowEvent{Message: &entities.NatsMessage{
		Subject:   msg.Subject(),
		Data:      msg.Data(),
		Header:    maps.Clone(msg.Headers()),
		Sequence:  &seq,
		Stream:    f.name,
		Timestamp: meta.Timestamp,
	}})
}

// lostDelivery asks the server whether it sent the consumer more messages than were received.
func (f *follower) lostDelivery(ctx context.Context, consumer jetstream.Consumer, received uint64) (bool, error) {
	ctx, cancel := corecontext.WithMaxTimeout(ctx, perAttemptTimeout)
	defer cancel()
	info, err := consumer.Info(ctx)
	if err != nil {
		return false, noAnswer(err)
	}
	return info.Delivered.Consumer > received, nil
}

// matches reports whether the filter takes subject.
func (f *follower) matches(subject string) bool {
	return f.opts.SubjectFilter == "" || natsutil.MatchSubject(f.opts.SubjectFilter, subject)
}
