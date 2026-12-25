// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"errors"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/errs"
)

// fetchMethodConsumer reads messages through a short-lived consumer; any other method reads them by number, with one
// request per message and without a consumer.
const fetchMethodConsumer = "consumer"

// everySubject is the filter that takes the messages of every subject.
const everySubject = ">"

// consumerIsNoBurden reports whether natscope may read a stream through a consumer of its own without anybody noticing.
// On the retentions other than limits every consumer has a say in what the stream keeps, and in a stream with a limited
// number of consumers one more takes the place of another.
func consumerIsNoBurden(cfg jetstream.StreamConfig) bool {
	return cfg.Retention == jetstream.LimitsPolicy && cfg.MaxConsumers <= 0
}

// readStored runs one read of the messages of a stream, through a consumer or by number, and falls back to the other
// way when the first one is closed to natscope: the account may have no consumer left, or no right to read by number.
// A read that falls back must go on where the first one stopped.
func readStored(cfg jetstream.StreamConfig, fetchMethod string, viaConsumer, byNumber func() error) error {
	switch {
	// A consumer would take the messages from a work queue.
	case fetchMethod != fetchMethodConsumer || cfg.Retention == jetstream.WorkQueuePolicy:
		return byNumber()
	case consumerIsNoBurden(cfg):
		if err := viaConsumer(); !noConsumerLeft(err) {
			return err
		}
		return byNumber()
	default:
		err := byNumber()
		if publishDenied(err) && viaConsumer() == nil {
			return nil
		}
		return err
	}
}

// noConsumerLeft reports whether the server refused a consumer because the stream, the account or the server has as many
// as it allows.
func noConsumerLeft(err error) bool {
	apiErr, ok := errors.AsType[*errs.NATSAPIError](err)
	return errors.Is(err, jetstream.ErrMaximumConsumersLimit) ||
		(ok && apiErr.ErrorCode == uint16(jetstream.JSErrCodeMaximumConsumersLimit))
}
