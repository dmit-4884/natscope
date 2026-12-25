// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"time"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

func checkPurge(req entities.StreamPurgeRequest) error {
	if req.Sequence > 0 && req.Keep > 0 {
		return &errs.NATSValidationError{Description: "a purge takes either a sequence or a number of messages to keep, not both"}
	}
	return nil
}

// CountPurge counts the messages PurgeStream would remove with the same options.
func (c *Client) CountPurge(ctx context.Context, name string, req entities.StreamPurgeRequest) (uint64, error) {
	if err := checkPurge(req); err != nil {
		return 0, err
	}
	ctx, cancel := corecontext.ApplyTimeout(ctx, DefaultTimeout)
	defer cancel()
	stream, info, err := c.streamToCount(ctx, name)
	if err != nil {
		return 0, err
	}
	if req.Sequence > 0 {
		return c.countBefore(ctx, stream, info, req.Filter, req.Sequence)
	}
	matching := info.State.Msgs
	if req.Filter != "" && req.Filter != everySubject {
		subjects, err := countSubjects(ctx, stream, req.Filter)
		if err != nil {
			return 0, err
		}
		matching = 0
		for _, messages := range subjects {
			matching += messages
		}
	}
	return overflow(matching, req.Keep), nil
}

// CountOverLimits counts the stored messages the server removes as soon as limits are saved.
func (c *Client) CountOverLimits(ctx context.Context, name string, limits entities.StreamLimits) (*entities.OverLimits, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, DefaultTimeout)
	defer cancel()
	stream, info, err := c.streamToCount(ctx, name)
	if err != nil {
		return nil, err
	}
	next := c.mergeStreamUpdate(info.Config, entities.StreamUpdateRequest{
		MaxMsgs: limits.MaxMsgs, MaxBytes: limits.MaxBytes, MaxAge: limits.MaxAge, MaxMsgsPerSubject: limits.MaxMsgsPerSubject,
		Discard: limits.Discard, Retention: limits.Retention,
	})
	state := info.State

	// Without a consumer nobody is interested, and the server empties the stream.
	if next.Retention == jetstream.InterestPolicy && info.Config.Retention != jetstream.InterestPolicy && state.Consumers == 0 {
		return &entities.OverLimits{Messages: state.Msgs}, nil
	}

	result := &entities.OverLimits{}
	reasons := 0
	add := func(messages uint64) {
		if messages > 0 {
			reasons++
		}
		result.Messages = max(result.Messages, messages)
	}
	// A stream that refuses new messages when full keeps the stored ones.
	if next.Discard == jetstream.DiscardOld {
		if next.MaxMsgs > 0 {
			add(overflow(state.Msgs, uint64(next.MaxMsgs)))
		}
		if next.MaxBytes > 0 && state.Bytes > uint64(next.MaxBytes) {
			average := max(state.Bytes/state.Msgs, 1)
			add(min((state.Bytes-uint64(next.MaxBytes)+average-1)/average, state.Msgs))
			result.Approximate = true
		}
	}
	if age, was := next.MaxAge, info.Config.MaxAge; age > 0 && (was == 0 || age < was) && state.Msgs > 0 {
		seq, seqErr := c.resolveSeqByTime(ctx, name, fetchMethodConsumer, time.Now().Add(-age))
		if seqErr != nil {
			return nil, seqErr
		}
		expired, countErr := c.countBefore(ctx, stream, info, "", seq)
		if countErr != nil {
			return nil, countErr
		}
		add(expired)
	}
	perSubject, stored := next.MaxMsgsPerSubject, info.Config.MaxMsgsPerSubject
	if perSubject > 0 && (stored <= 0 || perSubject < stored) {
		subjects, countErr := countSubjects(ctx, stream, everySubject)
		if countErr != nil {
			return nil, countErr
		}
		var over uint64
		for _, messages := range subjects {
			over += overflow(messages, uint64(perSubject))
		}
		add(over)
	}
	// Several limits remove partly the same messages.
	result.Approximate = result.Approximate || reasons > 1
	return result, nil
}

func (c *Client) streamToCount(ctx context.Context, name string) (jetstream.Stream, *jetstream.StreamInfo, error) {
	if err := validateNATSNameLength("stream name", name); err != nil {
		return nil, nil, wrapErr(err)
	}
	stream, err := c.jetStream.Stream(ctx, name)
	if err != nil {
		return nil, nil, wrapErr(coreerrs.WrapOperation(err, "get stream"))
	}
	return stream, stream.CachedInfo(), nil
}

// countBefore counts the messages before seq on the subjects of filter.
func (c *Client) countBefore(ctx context.Context, stream jetstream.Stream, info *jetstream.StreamInfo, filter string, seq uint64) (count uint64, err error) {
	if info.State.Msgs == 0 || seq <= info.State.FirstSeq {
		return 0, nil
	}
	if allSubjects(filter) != "" {
		// Without a consumer the server counts by subject only over the whole stream.
		if info.Config.Retention == jetstream.WorkQueuePolicy {
			return 0, errs.ErrWorkQueueConsumerNotAllowed
		}
		return c.countViaConsumer(ctx, stream, info, filter, seq)
	}
	err = readStored(info.Config, fetchMethodConsumer, func() (err error) {
		count, err = c.countViaConsumer(ctx, stream, info, filter, seq)
		return err
	}, func() (err error) {
		count, err = countByNumber(ctx, stream, info, seq)
		return err
	})
	return count, err
}

func (c *Client) countViaConsumer(ctx context.Context, stream jetstream.Stream, info *jetstream.StreamInfo, filter string, seq uint64) (uint64, error) {
	all, err := c.pendingFrom(ctx, stream, filter, info.State.FirstSeq)
	if err != nil {
		return 0, err
	}
	rest, err := c.pendingFrom(ctx, stream, filter, seq)
	return overflow(all, rest), err
}

// countByNumber counts the messages before seq from the list of the deleted ones.
func countByNumber(ctx context.Context, stream jetstream.Stream, info *jetstream.StreamInfo, seq uint64) (uint64, error) {
	if seq > info.State.LastSeq {
		return info.State.Msgs, nil
	}
	detailed, err := stream.Info(ctx, jetstream.WithDeletedDetails(true))
	if err != nil {
		return 0, wrapErr(coreerrs.WrapOperation(err, "get stream info"))
	}
	before := overflow(seq, detailed.State.FirstSeq)
	for _, deleted := range detailed.State.Deleted {
		if deleted < seq {
			before--
		}
	}
	return before, nil
}

// countSubjects counts the messages of each subject that matches filter.
func countSubjects(ctx context.Context, stream jetstream.Stream, filter string) (map[string]uint64, error) {
	info, err := stream.Info(ctx, jetstream.WithSubjectFilter(filter))
	if err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "count the messages by subject"))
	}
	return info.State.Subjects, nil
}

func overflow(count, limit uint64) uint64 {
	return count - min(count, limit)
}
