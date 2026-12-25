// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"fmt"
	"iter"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-atlas-core/retry"

	"github.com/dmit-4884/natscope/internal/errs"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// pullRetries is how many times a pull that found no responder is repeated.
const pullRetries = 5

// pullRetryDelay is the wait before the first repeated pull.
const pullRetryDelay = 25 * time.Millisecond

// pullRetryFactor multiplies the wait before each next repeated pull.
const pullRetryFactor = 2

// pullRetry repeats a pull while JetStream has no responder for it yet.
var pullRetry = retry.NewPolicy(
	retry.WithMaxAttempts(pullRetries),
	retry.WithNextDelay(retry.Exponential(pullRetryDelay, retry.WithExponentialFactor(pullRetryFactor))),
	retry.WithShouldRetry(func(err error) bool { return errors.Is(err, nats.ErrNoResponders) }),
)

// pulledBatch is a fetched batch whose first message was already received.
type pulledBatch struct {
	first jetstream.Msg
	batch jetstream.MessageBatch
}

// All yields the batch's messages in order.
func (b pulledBatch) All() iter.Seq[jetstream.Msg] {
	return func(yield func(jetstream.Msg) bool) {
		if b.first == nil || !yield(b.first) {
			return
		}
		for msg := range b.batch.Messages() {
			if !yield(msg) {
				return
			}
		}
	}
}

// Error is the batch's error once All has yielded every message.
func (b pulledBatch) Error() error {
	return b.batch.Error()
}

// failure is Error without the timeouts: that fewer messages came than wanted is no failure.
func (b pulledBatch) failure() error {
	if err := b.Error(); !coreerrs.IsContextDeadlineExceeded(err) && !errors.Is(err, nats.ErrTimeout) {
		return err
	}
	return nil
}

// fetchPull is consumer.Fetch that pulls again while the pull request finds no responder. It fails at once when the
// server refuses the request: such a pull is never answered, and a fetch reports that as a wait that brought nothing.
func (c *Client) fetchPull(ctx context.Context, consumer jetstream.Consumer, n int, wait time.Duration) (pulledBatch, error) {
	info := consumer.CachedInfo()
	subjects := apiSubjects(c.api, c.apiSubject("CONSUMER.MSG.NEXT."+info.Stream+"."+info.Name))
	var pulled pulledBatch
	err := pullRetry.Do(ctx, func(ctx context.Context) error {
		return c.permWatch.Watch(ctx, subjects, func(ctx context.Context) error {
			batch, err := consumer.Fetch(n, jetstream.FetchMaxWait(wait))
			if err != nil {
				return err
			}
			select {
			case first, ok := <-batch.Messages():
				if !ok && errors.Is(batch.Error(), nats.ErrNoResponders) {
					return batch.Error()
				}
				pulled = pulledBatch{first: first, batch: batch}
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		})
	})
	if err != nil {
		return pulled, anyConsumer(noAnswer(err), info.Name)
	}
	return pulled, nil
}

// drained tells what a pull that brought nothing means: lost reports that the server sent more than the received
// messages, done that the consumer has none left.
func drained(ctx context.Context, consumer jetstream.Consumer, received uint64) (lost, done bool) {
	info, err := consumer.Info(ctx)
	if err != nil {
		return false, false
	}
	lost = info.Delivered.Consumer > received
	return lost, !lost && info.NumPending == 0
}

// silentConsumer is the error of a consumer that keeps messages back over several pulls of wait each.
func (c *Client) silentConsumer(wait time.Duration) error {
	err := fmt.Errorf("%w: the consumer has messages left but the server sent none", errs.ErrNATSTimeout)
	return c.permWatch.explainTimeout(err, wait*scanEmptyFetches)
}
