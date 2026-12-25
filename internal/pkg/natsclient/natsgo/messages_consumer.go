// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"sync"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-atlas-core/runtime/panics"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// browseConsumerInactiveThreshold is the server-side safety net keeping the
// browse consumer alive if our defer DeleteConsumer gets killed mid-flight.
const browseConsumerInactiveThreshold = 10 * time.Second

const (
	// backwardAim is how many times the wanted messages a backward window aims to hold, backwardMost how many times it may.
	backwardAim  = 2
	backwardMost = 4

	// emptyWindowGrowth widens a window that holds no match.
	emptyWindowGrowth = 16
)

// temporaryConsumer is the configuration of a consumer for one reading. The server removes it once nobody has pulled for
// inactive.
func temporaryConsumer(prefix string, inactive time.Duration) jetstream.ConsumerConfig {
	return jetstream.ConsumerConfig{
		Name:              prefix + nats.NewInbox()[7:],
		AckPolicy:         jetstream.AckNonePolicy,
		InactiveThreshold: inactive,
		MemoryStorage:     true,
	}
}

// browseConsumer is the configuration of a consumer that reads the messages of filter from seq on.
func browseConsumer(filter string, seq uint64) jetstream.ConsumerConfig {
	cfg := temporaryConsumer(browseConsumerPrefix, browseConsumerInactiveThreshold)
	cfg.DeliverPolicy, cfg.OptStartSeq, cfg.FilterSubject = jetstream.DeliverByStartSequencePolicy, seq, filter
	return cfg
}

// pageViaConsumer reads a page through ephemeral consumers. A consumer only goes forward, so a backward page is the end
// of a window that holds a little more than it. The stream may grow and shrink meanwhile: the counts of the server only
// guess how wide the window should be, and what was read tells whether the page is full.
func (c *Client) pageViaConsumer(
	ctx context.Context,
	stream jetstream.Stream,
	info *jetstream.StreamInfo,
	read pageRead,
) ([]*entities.Message, error) {
	firstPull := fetchSize(int(info.State.Msgs), int(info.State.Bytes))
	if !read.backward {
		return c.readWindow(ctx, stream, read, browseWindow{start: read.from, end: math.MaxUint64, firstPull: firstPull})
	}

	messages := make([]*entities.Message, 0, read.want)
	first := max(info.State.FirstSeq, 1)
	for end := read.from; end >= first && len(messages) < read.want; {
		start, expected, err := c.backwardWindow(ctx, stream, info, read.filter, end, read.want-len(messages))
		if err != nil {
			return nil, err
		}
		found, err := c.readWindow(ctx, stream, read, browseWindow{start: start, end: end, expected: expected, firstPull: firstPull})
		if err != nil {
			return nil, err
		}
		slices.Reverse(found)
		messages = append(messages, found...)
		end = start - 1
	}
	return messages[:min(len(messages), read.want)], nil
}

// backwardWindow guesses the first sequence of a window ending at end that holds the wanted matches of filter but no more
// than backwardMost times that, or gives the stream's first sequence. expected is how many the window seems to hold.
func (c *Client) backwardWindow(
	ctx context.Context,
	stream jetstream.Stream,
	info *jetstream.StreamInfo,
	filter string,
	end uint64,
	wanted int,
) (start, expected uint64, err error) {
	first, last, want := max(info.State.FirstSeq, 1), info.State.LastSeq, uint64(wanted)
	span := end - first + 1
	if filter == "" {
		// Even with every missing message of the stream in it, a window this wide has the wanted ones.
		missing := last - first + 1 - min(info.State.Msgs, last-first+1)
		if wide := want + missing; wide <= want*backwardMost {
			wide = min(wide, span)
			return end - wide + 1, wide, nil
		}
	}

	total := info.State.Msgs
	if filter != "" || end != last {
		if total, err = c.countRange(ctx, stream, filter, first, end); err != nil {
			return 0, 0, err
		}
	}
	if total <= want {
		return first, total, nil
	}

	// The matches are as dense as on average, until a count says otherwise.
	window := scaledWindow(span, total, want*backwardAim, span)
	fewer := end + 1
	for {
		start = end - window + 1
		n, err := c.countRange(ctx, stream, filter, start, end)
		if err != nil {
			return 0, 0, err
		}
		if n < want && window < span {
			fewer = start
			window = scaledWindow(window, n, want*backwardAim, span)
			continue
		}
		for n > want*backwardMost && fewer-start > 1 {
			mid := start + (fewer-start)>>1
			m, err := c.countRange(ctx, stream, filter, mid, end)
			if err != nil {
				return 0, 0, err
			}
			if m >= want {
				start, n = mid, m
			} else {
				fewer = mid
			}
		}
		return start, n, nil
	}
}

// scaledWindow is how many sequences should hold the wanted matches when width of them hold n, but no more than span.
func scaledWindow(width, n, wanted, span uint64) uint64 {
	scaled := float64(width) * emptyWindowGrowth
	if n > 0 {
		scaled = math.Ceil(float64(width) * float64(wanted) / float64(n))
	}
	if scaled < float64(span) {
		return max(uint64(scaled), 1)
	}
	return span
}

// countRange counts the matches of filter from sequence from to sequence to. The server only counts up to the end of the
// stream, so this is the difference of two counts. They travel together, and messages that come or go between them make
// the difference a guess.
func (c *Client) countRange(ctx context.Context, stream jetstream.Stream, filter string, from, to uint64) (uint64, error) {
	var above uint64
	var aboveErr error
	var counting sync.WaitGroup
	counting.Go(func() {
		defer panics.Handle(ctx)
		above, aboveErr = c.pendingFrom(ctx, stream, filter, to+1)
	})
	all, err := c.pendingFrom(ctx, stream, filter, from)
	counting.Wait()
	return overflow(all, above), cmp.Or(err, aboveErr)
}

// pendingFrom counts the matches of filter from seq on.
func (c *Client) pendingFrom(ctx context.Context, stream jetstream.Stream, filter string, seq uint64) (uint64, error) {
	cfg := browseConsumer(filter, seq)
	consumer, release, err := c.readConsumer(ctx, stream, cfg)
	if err != nil {
		return 0, anyConsumer(noAnswer(err), cfg.Name)
	}
	release()
	return consumer.CachedInfo().NumPending, nil
}

// errLostDelivery means a delivery never reached this client, so the window has a hole.
var errLostDelivery = fmt.Errorf("%w: a message was lost on a slow link, try again", errs.ErrNATSTimeout)

// browseWindow is a range of sequences to read through one consumer. expected is how many messages it seems to hold,
// firstPull how many to ask for at once before their size is known.
type browseWindow struct {
	start, end uint64
	expected   uint64
	firstPull  int
}

// readWindow reads the messages of window oldest first: the first ones a forward page wants, the last ones a backward page
// does. A window
// that lost a delivery on a slow link is read again with twice the wait.
func (c *Client) readWindow(ctx context.Context, stream jetstream.Stream, read pageRead, window browseWindow) ([]*entities.Message, error) {
	for wait := scanFetchWait; ; wait *= 2 {
		messages, err := c.readWindowOnce(ctx, stream, read, window, wait)
		if !errors.Is(err, errLostDelivery) || wait >= scanFetchWaitMax {
			return messages, wrapErr(err)
		}
	}
}

func (c *Client) readWindowOnce(
	ctx context.Context,
	stream jetstream.Stream,
	read pageRead,
	window browseWindow,
	wait time.Duration,
) ([]*entities.Message, error) {
	cfg := browseConsumer(read.filter, window.start)
	consumer, release, err := c.readConsumer(ctx, stream, cfg)
	if err != nil {
		return nil, anyConsumer(err, cfg.Name)
	}
	defer release()
	if ci := consumer.CachedInfo(); ci != nil && ci.NumPending == 0 {
		return []*entities.Message{}, nil
	}
	return c.pullWindow(ctx, consumer, read, window, wait)
}

// pullWindow pulls the messages of window, waiting up to wait for each pull. A delivery lost on the way fails the read
// with errLostDelivery instead of leaving a hole, and so does a consumer that keeps its messages back.
func (c *Client) pullWindow(
	ctx context.Context,
	consumer jetstream.Consumer,
	read pageRead,
	window browseWindow,
	wait time.Duration,
) ([]*entities.Message, error) {
	messages := make([]*entities.Message, 0, read.want)
	var received, bytesRead uint64
	size := max(window.firstPull, 1)
	for empty := 0; ; {
		left := read.want - len(messages)
		if read.backward {
			// The message after the expected ones tells that the window ends. Those above it are of no use to the page.
			if left = read.want; received <= window.expected {
				left = int(min(window.expected-received+1, scanFetchMax))
			}
		}
		batch, err := c.fetchPull(ctx, consumer, min(left, size), wait)
		if err != nil {
			return nil, wrapErr(coreerrs.Wrap(err, "fetch messages"))
		}
		got := 0
		for msg := range batch.All() {
			got++
			meta, metaErr := msg.Metadata()
			if metaErr != nil || meta == nil {
				continue
			}
			if meta.Sequence.Consumer != received+1 {
				return nil, errLostDelivery
			}
			if meta.Sequence.Stream > window.end {
				return messages, nil
			}
			received++
			bytesRead += uint64(len(msg.Data()))
			if read.backward && len(messages) == read.want {
				messages[0] = nil
				messages = messages[1:]
			}
			messages = append(messages, read.cut.message(meta.Sequence.Stream, msg.Subject(), meta.Timestamp, msg.Data(), msg.Headers()))
			if meta.NumPending == 0 || meta.Sequence.Stream == window.end || !read.backward && read.enough(len(messages), int(bytesRead)) {
				return messages, nil
			}
		}
		if batchErr := batch.failure(); batchErr != nil {
			return nil, batchErr
		}
		if got > 0 {
			empty = 0
			if received > 0 {
				size = fetchSize(int(received), int(bytesRead))
			}
			continue
		}
		lost, consumed := drained(ctx, consumer, received)
		if lost {
			return nil, errLostDelivery
		}
		if consumed {
			return messages, nil
		}
		if empty++; empty >= scanEmptyFetches {
			return nil, c.silentConsumer(wait)
		}
	}
}
