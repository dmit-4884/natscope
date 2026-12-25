// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-atlas-core/retry"
	"github.com/altessa-s/go-atlas-core/runtime/concurrency"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	slogx "github.com/altessa-s/go-slogx"
)

// fetchParallelTimeout is the fallback batch deadline when the caller's ctx has
// none, so a wedged server can't hang the response for minutes.
const fetchParallelTimeout = 30 * time.Second

// transientFetchRetries is the per-seq retry budget for transient errors and
// per-attempt timeouts (~15s on a wedged path, inside the 30s budget).
const transientFetchRetries = 3

// transientFetchBackoff is the inter-retry wait — short enough for the budget,
// long enough to let reconnect recover.
const transientFetchBackoff = 250 * time.Millisecond

// perAttemptTimeout caps each GetMsg so the first call can't wedge the full
// deadline after a reconnect (reply routing briefly desynced), starving retries.
const perAttemptTimeout = 5 * time.Second

// isTransientFetchError reports whether a GetMsg failure is worth retrying
// (NATS "later" errors + per-attempt deadline); parent-ctx cancel handled separately.
func isTransientFetchError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, nats.ErrConnectionClosed) ||
		errors.Is(err, nats.ErrTimeout) ||
		errors.Is(err, nats.ErrNoResponders) ||
		errors.Is(err, nats.ErrDisconnected) {
		return true
	}
	return false
}

// fetchMessagesParallel fans seqs across an I/O-bound worker pool; the first
// hard failure discards the partial result, holes (ErrMsgNotFound) are skipped.
func (c *Client) fetchMessagesParallel(
	ctx context.Context,
	stream jetstream.Stream,
	seqs []uint64,
) (map[uint64]*jetstream.RawStreamMsg, error) {
	ctx, cancel := corecontext.WithDefault(ctx, fetchParallelTimeout)
	defer cancel()

	var mu sync.Mutex
	msgMap := make(map[uint64]*jetstream.RawStreamMsg, len(seqs))

	// stopOnError cancels the batch on the first hard failure; holes
	// (ErrMsgNotFound under retention pruning) are skipped, not aborted.
	err := concurrency.Process(ctx, seqs,
		func(ctx context.Context, seq uint64) error {
			msg, err := c.getMsgWithRetry(ctx, stream, seq)
			if err != nil {
				if errors.Is(err, jetstream.ErrMsgNotFound) {
					return nil
				}
				return err
			}
			mu.Lock()
			msgMap[seq] = msg
			mu.Unlock()
			return nil
		},
		concurrency.WithConcurrency[uint64](min(optimalFetchConcurrency(), len(seqs))),
		concurrency.WithStopOnError[uint64](),
	)

	// A parent-context cancel returns whatever was collected; any other cause
	// discards the partial result.
	if err != nil && !coreerrs.IsContextCanceled(err) {
		c.logger.WarnContext(ctx, "fetchMessagesParallel: fetch failed",
			slog.Int("total", len(seqs)),
			slog.Int("fetched_before_abort", len(msgMap)),
			slogx.Error(err))
		return nil, err
	}

	return msgMap, nil
}

// getMsgWithRetry retries GetMsg on transient errors and per-attempt timeouts;
// parent-ctx cancel aborts immediately.
func (c *Client) getMsgWithRetry(
	ctx context.Context,
	stream jetstream.Stream,
	seq uint64,
	opts ...jetstream.GetMsgOpt,
) (*jetstream.RawStreamMsg, error) {
	var msg *jetstream.RawStreamMsg
	err := retry.Do(ctx, func(ctx context.Context) error {
		attemptCtx, cancel := corecontext.WithMaxTimeout(ctx, perAttemptTimeout)
		defer cancel()
		got, err := stream.GetMsg(attemptCtx, seq, opts...)
		if err != nil {
			return err
		}
		msg = got
		return nil
	},
		retry.WithMaxAttempts(transientFetchRetries),
		retry.WithNextDelay(func(int, error) time.Duration { return transientFetchBackoff }),
		retry.WithShouldRetry(fetchRetryable(ctx)),
	)
	if err != nil {
		return nil, wrapErr(noAnswer(err))
	}
	return msg, nil
}

// fetchRetryable retries per-attempt timeouts and transient NATS errors; a
// parent-ctx cancel or a missing message (retention hole) is terminal.
func fetchRetryable(parent context.Context) retry.ShouldRetryFunc {
	return func(err error) bool {
		if parent.Err() != nil || errors.Is(err, jetstream.ErrMsgNotFound) {
			return false
		}
		return coreerrs.IsContextDeadlineExceeded(err) || isTransientFetchError(err)
	}
}
