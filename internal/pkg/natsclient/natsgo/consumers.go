// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-atlas-core/runtime/concurrency"
	"github.com/altessa-s/go-atlas-core/runtime/panics"
	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	corecontext "github.com/altessa-s/go-atlas-core/context"
	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// Name prefixes of the short-lived consumers natscope creates to read streams.
const (
	liveConsumerPrefix    = "natscope-live-"
	browseConsumerPrefix  = "natscope-browse-"
	timeResConsumerPrefix = "natscope-timeres-"
)

// ephemeralCleanupTimeout bounds the deletion of a consumer natscope created for itself.
const ephemeralCleanupTimeout = 5 * time.Second

// ownConsumer is a consumer of this client; none of the users, who see neither its name nor its count.
type ownConsumer struct {
	stream string
	// exists is set once the server has it, and so counts it.
	exists bool
}

// readConsumer creates the consumer cfg names to read stream for one call; release deletes it. The consumer is one of
// the client's own meanwhile. The creation goes on when the caller leaves: only a consumer known to exist can be deleted.
func (c *Client) readConsumer(
	ctx context.Context,
	stream jetstream.Stream,
	cfg jetstream.ConsumerConfig,
) (_ jetstream.Consumer, release func(), err error) {
	own := ownConsumer{stream: stream.CachedInfo().Config.Name}
	c.ownConsumers.Store(cfg.Name, own)
	detached := context.WithoutCancel(ctx)
	remove := func() {
		defer c.ownConsumers.Delete(cfg.Name)
		cleanupCtx, cancel := corecontext.ApplyTimeout(detached, ephemeralCleanupTimeout)
		defer cancel()
		_ = stream.DeleteConsumer(cleanupCtx, cfg.Name) //nolint:errcheck // the server drops an idle consumer by itself
	}

	type creation struct {
		consumer jetstream.Consumer
		err      error
	}
	created := make(chan creation, 1)
	go func() {
		defer panics.Handle(detached)
		createCtx, cancel := context.WithCancel(detached)
		if deadline, ok := ctx.Deadline(); ok {
			createCtx, cancel = context.WithDeadline(detached, deadline.Add(ephemeralCleanupTimeout))
		}
		defer cancel()
		consumer, createErr := stream.CreateConsumer(createCtx, cfg)
		created <- creation{consumer: consumer, err: createErr}
	}()

	select {
	case result := <-created:
		if result.err != nil {
			c.ownConsumers.Delete(cfg.Name)
			return nil, nil, result.err
		}
		own.exists = true
		c.ownConsumers.Store(cfg.Name, own)
		return result.consumer, remove, nil
	case <-ctx.Done():
		go func() {
			defer panics.Handle(detached)
			<-created
			remove()
		}()
		return nil, nil, ctx.Err()
	}
}

// isOwnConsumer reports whether this client created the consumer to read a stream.
func (c *Client) isOwnConsumer(name string) bool {
	_, own := c.ownConsumers.Load(name)
	return own
}

// withoutOwnConsumers takes the consumers this client reads the stream through off the count of its consumers.
func (c *Client) withoutOwnConsumers(info *entities.StreamInfo) *entities.StreamInfo {
	if info.State == nil {
		return info
	}
	c.ownConsumers.Range(func(_, value any) bool {
		if own, ok := value.(ownConsumer); ok && own.exists && own.stream == info.Config.Name && info.State.Consumers > 0 {
			info.State.Consumers--
		}
		return true
	})
	return info
}

// GetConsumersOverview lists every stream, then the consumers of each in parallel; a stream whose consumers
// cannot be listed is reported in UnreadableStreams instead of failing the call. Raw JSON is left out to keep
// a frequent poll small. Callers asking while a listing is in flight share it, so open tabs and agents polling
// the overview together cost one listing; the shared listing outlives a caller that gives up, up to the
// client's default timeout.
func (c *Client) GetConsumersOverview(ctx context.Context) (*entities.ConsumersOverview, error) {
	listing := c.overviews.DoChan("", func() (overview any, err error) {
		shared, cancel := corecontext.WithMaxTimeout(context.WithoutCancel(ctx), c.defaultTimeout)
		defer cancel()
		defer panics.Handle(shared, func(_ context.Context, r any) {
			err = fmt.Errorf("list consumers overview: panic: %v", r)
		})
		return c.consumersOverview(shared)
	})
	select {
	case <-ctx.Done():
		return nil, wrapErr(ctx.Err())
	case res := <-listing:
		if res.Err != nil {
			return nil, res.Err
		}
		overview, ok := res.Val.(*entities.ConsumersOverview)
		if !ok {
			return nil, fmt.Errorf("list consumers overview: unexpected result %T", res.Val)
		}
		shared := *overview
		shared.Consumers = slices.Clone(overview.Consumers)
		shared.Streams = slices.Clone(overview.Streams)
		shared.UnreadableStreams = slices.Clone(overview.UnreadableStreams)
		return &shared, nil
	}
}

// consumersOverview builds one consumers overview.
func (c *Client) consumersOverview(ctx context.Context) (*entities.ConsumersOverview, error) {
	streams, err := c.ListStreams(ctx)
	if err != nil {
		return nil, err
	}

	type streamConsumers struct {
		consumers []entities.ConsumerInfo
		err       error
	}
	perStream, err := concurrency.ProcessCollect(ctx, streams,
		func(ctx context.Context, stream entities.StreamInfo) (streamConsumers, error) {
			defer panics.Handle(ctx)
			if stream.State.Consumers == 0 {
				return streamConsumers{}, nil
			}
			consumers, listErr := c.listConsumers(ctx, stream.Config.Name)
			return streamConsumers{consumers: consumers, err: listErr}, nil
		},
	)
	if err != nil {
		return nil, wrapErr(err)
	}
	if err := ctx.Err(); err != nil {
		return nil, wrapErr(err)
	}

	overview := &entities.ConsumersOverview{Consumers: []entities.ConsumerInfo{}, Streams: []entities.StreamInfo{}}
	for i, listed := range perStream {
		stream := streams[i]
		switch {
		case errors.Is(listed.err, errs.ErrStreamNotFound):
			continue
		case listed.err != nil:
			overview.UnreadableStreams = append(overview.UnreadableStreams, unreadableStream(stream.Config.Name, listed.err))
		default:
			for _, consumer := range listed.consumers {
				consumer.Raw = ""
				overview.Consumers = append(overview.Consumers, consumer)
			}
		}
		stream.Raw = ""
		overview.Streams = append(overview.Streams, stream)
	}
	return overview, nil
}

// consumerListPage is one page of the CONSUMER.LIST response.
type consumerListPage struct {
	Total     int                       `json:"total"`
	Consumers []*jetstream.ConsumerInfo `json:"consumers"`
	Error     *jetstream.APIError       `json:"error,omitempty"`
}

// listConsumers pages CONSUMER.LIST of a stream whose info the caller already has, so no STREAM.INFO precedes it.
func (c *Client) listConsumers(ctx context.Context, streamName string) ([]entities.ConsumerInfo, error) {
	consumers := []entities.ConsumerInfo{}
	for offset := 0; ; {
		reqData, err := json.Marshal(struct {
			Offset int `json:"offset"`
		}{Offset: offset})
		if err != nil {
			return nil, wrapErr(coreerrs.WrapOperation(err, "marshal consumer list request"))
		}
		msg, err := c.request(ctx, c.apiSubject("CONSUMER.LIST."+streamName), reqData)
		if err != nil {
			return nil, wrapErr(coreerrs.WrapOperation(err, "list consumers"))
		}
		var page consumerListPage
		if err := json.Unmarshal(msg.Data, &page); err != nil {
			return nil, wrapErr(coreerrs.WrapOperation(err, "unmarshal consumer list"))
		}
		if page.Error != nil {
			return nil, wrapErr(page.Error)
		}
		for _, info := range page.Consumers {
			if info == nil || c.isOwnConsumer(info.Name) {
				continue
			}
			consumers = append(consumers, *toConsumerInfo(info, streamName))
		}
		offset += len(page.Consumers)
		if len(page.Consumers) == 0 || offset >= page.Total {
			return consumers, nil
		}
	}
}

func unreadableStream(name string, err error) entities.UnreadableStream {
	if permErr, ok := errors.AsType[*errs.NATSPermissionError](err); ok {
		return entities.UnreadableStream{
			Stream: name,
			Access: &entities.AccessCheck{Status: entities.AccessDenied, Operation: permErr.Operation, Subject: permErr.Subject},
		}
	}
	return entities.UnreadableStream{Stream: name, Err: err}
}

// CreateConsumer creates a new consumer on a stream.
func (c *Client) CreateConsumer(
	ctx context.Context,
	streamName string,
	config entities.ConsumerCreateRequest,
) (*entities.ConsumerInfo, error) {
	_ = normalize.Normalize(&config) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	if err := validateConsumerRequestLengths(streamName, config.Name, config.FilterSubject, config.FilterSubjects); err != nil {
		return nil, wrapErr(err)
	}
	// Check the trimmed name; a blank durable name becomes ephemeral.
	if !config.Ephemeral && config.Name == "" {
		return nil, wrapErr(&errs.NATSValidationError{Description: "consumer name is required"})
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return nil, wrapErr(err)
	}

	jsConfig, err := toJetStreamConsumerConfig(config)
	if err != nil {
		return nil, wrapErr(err)
	}
	if err = c.requireFeatures(ctx, consumerConfigFeatures(*jsConfig)...); err != nil {
		return nil, err
	}

	// NATS answers a create with the settings of an existing consumer as if it had made a new one.
	if config.Name != "" {
		if _, err = stream.Consumer(ctx, config.Name); err == nil {
			return nil, wrapErr(errs.ErrConsumerExists)
		}
	}
	consumer, err := stream.CreateConsumer(ctx, *jsConfig)
	if err != nil {
		return nil, wrapErr(err)
	}

	return toConsumerInfo(consumer.CachedInfo(), streamName), nil
}

// lockConsumerConfig serializes the calls that change the configuration of one consumer.
func (c *Client) lockConsumerConfig(ctx context.Context, streamName, consumerName string) (unlock func(), err error) {
	unlock, err = c.configLocks.Lock(ctx, streamName+"\x00"+consumerName)
	return unlock, wrapErr(err)
}

// UpdateConsumer updates an existing consumer configuration.
func (c *Client) UpdateConsumer(
	ctx context.Context,
	streamName, consumerName string,
	config entities.ConsumerUpdateRequest,
) (*entities.ConsumerInfo, error) {
	_ = normalize.Normalize(&config) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	if config.FilterSubject != nil && len(config.FilterSubjects) > 0 {
		return nil, wrapErr(&errs.NATSValidationError{Description: "filter_subject and filter_subjects are mutually exclusive"})
	}
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return nil, wrapErr(err)
	}
	if err := validateNATSNameLength("consumer name", consumerName); err != nil {
		return nil, wrapErr(err)
	}
	// The consumer name goes into a hand-built subject, so reject separator and wildcard characters.
	if err := validateConsumerNameChars(consumerName); err != nil {
		return nil, wrapErr(err)
	}
	if config.FilterSubject != nil {
		if err := validateNATSSubjectLength("filter subject", *config.FilterSubject); err != nil {
			return nil, wrapErr(err)
		}
	}
	for _, s := range config.FilterSubjects {
		if err := validateNATSSubjectLength("filter subject", s); err != nil {
			return nil, wrapErr(err)
		}
	}

	unlock, err := c.lockConsumerConfig(ctx, streamName, consumerName)
	if err != nil {
		return nil, err
	}
	defer unlock()

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return nil, wrapErr(err)
	}

	msg, err := c.request(ctx, c.apiSubject("CONSUMER.INFO."+streamName+"."+consumerName), nil)
	if err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "get consumer info"))
	}

	var infoResp struct {
		Config *jetstream.ConsumerConfig `json:"config"`
		Error  *jetstream.APIError       `json:"error,omitempty"`
	}
	if err = json.Unmarshal(msg.Data, &infoResp); err != nil {
		return nil, wrapErr(coreerrs.WrapOperation(err, "unmarshal consumer info"))
	}
	if infoResp.Error != nil {
		// The hand-built subject bypasses the SDK's not-found translation.
		if infoResp.Error.ErrorCode == jetstream.JSErrCodeConsumerNotFound {
			return nil, wrapErr(jetstream.ErrConsumerNotFound)
		}
		return nil, wrapErr(&errs.NATSAPIError{
			Code:        infoResp.Error.Code,
			ErrorCode:   uint16(infoResp.Error.ErrorCode),
			Description: infoResp.Error.Description,
		})
	}
	if infoResp.Config == nil {
		return nil, wrapErr(errs.ErrConsumerNotFound)
	}

	if err = checkConfigBase(config.ExpectedInfo, infoResp.Config); err != nil {
		return nil, err
	}
	updatedConfig := applyConsumerUpdate(*infoResp.Config, config)
	if err = c.requireFeatures(ctx, consumerConfigFeatures(updatedConfig)...); err != nil {
		return nil, err
	}

	consumer, err := stream.UpdateConsumer(ctx, updatedConfig)
	if err != nil {
		return nil, wrapErr(err)
	}

	return toConsumerInfo(consumer.CachedInfo(), streamName), nil
}

// DeleteConsumer deletes a consumer from a stream.
func (c *Client) DeleteConsumer(ctx context.Context, streamName string, consumerName string) error {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return wrapErr(err)
	}
	if err := validateNATSNameLength("consumer name", consumerName); err != nil {
		return wrapErr(err)
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return wrapErr(err)
	}

	if err := stream.DeleteConsumer(ctx, consumerName); err != nil {
		return wrapErr(err)
	}

	return nil
}

// PauseConsumer pauses a consumer until the supplied RFC3339 timestamp.
func (c *Client) PauseConsumer(
	ctx context.Context,
	streamName, consumerName string,
	pauseUntil string,
) (*entities.ConsumerPauseResponse, error) {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return nil, wrapErr(err)
	}
	if err := validateNATSNameLength("consumer name", consumerName); err != nil {
		return nil, wrapErr(err)
	}

	pauseUntilTime, err := time.Parse(time.RFC3339, pauseUntil)
	if err != nil {
		// NATSValidationError keeps the field-specific message that ErrInvalidRequest would replace.
		return nil, wrapErr(&errs.NATSValidationError{
			Description: fmt.Sprintf("invalid pause_until %q: must be RFC3339", pauseUntil),
			Cause:       err,
		})
	}
	if !pauseUntilTime.After(time.Now()) {
		return nil, &errs.NATSValidationError{
			Description: fmt.Sprintf("pause_until %s is not in the future; resume the consumer instead", pauseUntil),
		}
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return nil, wrapErr(err)
	}

	unlock, err := c.lockConsumerConfig(ctx, streamName, consumerName)
	if err != nil {
		return nil, err
	}
	defer unlock()
	resp, err := stream.PauseConsumer(ctx, consumerName, pauseUntilTime)
	if err != nil {
		return nil, wrapErr(err)
	}

	return &entities.ConsumerPauseResponse{
		Paused:         resp.Paused,
		PauseUntil:     &resp.PauseUntil,
		PauseRemaining: resp.PauseRemaining,
	}, nil
}

// ResumeConsumer resumes a paused consumer and returns the server's post-resume state.
func (c *Client) ResumeConsumer(ctx context.Context, streamName string, consumerName string) (*entities.ConsumerPauseResponse, error) {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return nil, wrapErr(err)
	}
	if err := validateNATSNameLength("consumer name", consumerName); err != nil {
		return nil, wrapErr(err)
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return nil, wrapErr(err)
	}

	unlock, err := c.lockConsumerConfig(ctx, streamName, consumerName)
	if err != nil {
		return nil, err
	}
	defer unlock()
	resp, err := stream.ResumeConsumer(ctx, consumerName)
	if err != nil {
		return nil, wrapErr(err)
	}

	return &entities.ConsumerPauseResponse{
		Paused:         resp.Paused,
		PauseUntil:     &resp.PauseUntil,
		PauseRemaining: resp.PauseRemaining,
	}, nil
}

// ResetConsumer resets a consumer's delivery state; a nil sequence keeps the
// ack floor, a sequence makes the next delivery start at it.
func (c *Client) ResetConsumer(
	ctx context.Context,
	streamName, consumerName string,
	sequence *uint64,
) (*entities.ConsumerResetResponse, error) {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return nil, wrapErr(err)
	}
	if err := validateNATSNameLength("consumer name", consumerName); err != nil {
		return nil, wrapErr(err)
	}
	if err := c.requireFeatures(ctx, featConsumerReset); err != nil {
		return nil, err
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return nil, wrapErr(err)
	}
	if _, err = stream.Consumer(ctx, consumerName); err != nil {
		return nil, wrapErr(err)
	}
	if info := stream.CachedInfo(); sequence != nil && info != nil && *sequence > info.State.LastSeq+1 {
		return nil, &errs.NATSValidationError{
			Description: fmt.Sprintf("sequence %d is beyond the stream's last sequence %d", *sequence, info.State.LastSeq),
		}
	}

	var resp *jetstream.ConsumerResetResponse
	if sequence != nil {
		resp, err = stream.ResetConsumerToSequence(ctx, consumerName, *sequence)
	} else {
		resp, err = stream.ResetConsumer(ctx, consumerName)
	}
	if err != nil {
		return nil, wrapErr(err)
	}

	out := &entities.ConsumerResetResponse{ResetSeq: resp.ResetSeq}
	if resp.ConsumerInfo != nil {
		out.Consumer = toConsumerInfo(resp.ConsumerInfo, streamName)
	}
	return out, nil
}

// applyConsumerUpdate merges the set fields of update onto the server's
// current config.
func applyConsumerUpdate(current jetstream.ConsumerConfig, update entities.ConsumerUpdateRequest) jetstream.ConsumerConfig {
	convert.Convert(update, &current,
		convert.WithValueMode(convert.IgnoreNilValues),
		convert.WithIgnoreFields("FilterSubject", "FilterSubjects"),
	)
	if update.FilterSubject != nil {
		current.FilterSubject = *update.FilterSubject
		current.FilterSubjects = nil
	}
	if len(update.FilterSubjects) > 0 {
		current.FilterSubjects = update.FilterSubjects
		current.FilterSubject = ""
	}
	if update.PriorityPolicy != nil && *update.PriorityPolicy == entities.PriorityNone {
		current.PriorityGroups = nil
		current.PinnedTTL = 0
	}
	return current
}

// UnpinConsumer releases the pinned client of a consumer priority group.
func (c *Client) UnpinConsumer(ctx context.Context, streamName, consumerName, group string) error {
	if err := validateNATSNameLength("stream name", streamName); err != nil {
		return wrapErr(err)
	}
	if err := validateNATSNameLength("consumer name", consumerName); err != nil {
		return wrapErr(err)
	}
	if err := c.requireFeatures(ctx, featPriorityGroups); err != nil {
		return err
	}

	stream, err := c.jetStream.Stream(ctx, streamName)
	if err != nil {
		return wrapErr(err)
	}
	if err := stream.UnpinConsumer(ctx, consumerName, group); err != nil {
		return wrapErr(err)
	}
	return nil
}
