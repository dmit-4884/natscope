// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"cmp"
	"context"

	"github.com/altessa-s/go-atlas-core/runtime/panics"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/messagefilter"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"
)

// fetchMethodDirect is the fetch method of users who may not create consumers.
const fetchMethodDirect = "direct"

// Subscribe runs one live session; emit is invoked for every event, one at a time, until ctx ends or emit errors.
func (s *Service) Subscribe(ctx context.Context, in *entities.LiveSubscribeRequest, emit func(*entities.LiveEvent) error) error {
	if err := validateSource(in); err != nil {
		return err
	}
	matcher, err := messagefilter.New(in.Filter)
	if err != nil {
		return err
	}
	place, release, err := s.slots.acquire(ctx, in.Browser)
	if err != nil {
		return err
	}
	defer release()
	connectionGone, err := s.natsService.ConnectionGone(ctx, in.ConnectionID)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	applied, direct := s.resolveSettings(ctx, in)
	sess := &session{service: s, connectionID: in.ConnectionID, limits: applied, matcher: matcher, emit: emit}
	s.registerSession(sess)
	defer s.unregisterSession(sess)

	source := make(chan item, sourceBuffer)
	if in.Stream != nil {
		go func() {
			defer panics.Handle(ctx)
			s.follow(ctx, in.ConnectionID, in.Stream, direct, source)
		}()
	} else {
		listener, err := s.listen(ctx, in.ConnectionID, in.Subjects)
		if err != nil {
			return err
		}
		defer listener.close()
		sess.listener = listener
		if err := emit(&entities.LiveEvent{Started: &entities.LiveStarted{}}); err != nil {
			return err
		}
		go func() {
			defer panics.Handle(ctx)
			listener.arrivals.passOn(ctx, source)
		}()
	}
	return sess.run(ctx, source, connectionGone, place.lost)
}

// validateSource rejects a malformed subject pattern before any NATS work happens.
func validateSource(in *entities.LiveSubscribeRequest) error {
	var patterns []string
	switch {
	case in.Stream != nil:
		if in.Stream.SubjectFilter != "" {
			patterns = []string{in.Stream.SubjectFilter}
		}
	case in.Subjects != nil && len(in.Subjects.Subjects) > 0:
		patterns = append(patterns, in.Subjects.Subjects...)
		patterns = append(patterns, in.Subjects.Exclude...)
	default:
		return &errs.NATSValidationError{Description: "a live subscription needs a stream or a subject"}
	}
	for _, pattern := range patterns {
		if err := natssubject.ValidateSubjectPattern(pattern); err != nil {
			return err
		}
	}
	return nil
}

// follow sends what the stream has to out until ctx ends or following fails. It reads no faster than out is taken, and
// the stream keeps the rest meanwhile.
func (s *Service) follow(ctx context.Context, connectionID string, in *entities.LiveStreamSource, direct bool, out chan<- item) {
	opts := entities.FollowOptions{SubjectFilter: in.SubjectFilter, MaxBacklog: maxBacklog, WithoutConsumer: direct}
	if in.FromSequence != nil {
		opts.FromSequence = *in.FromSequence
		if in.StreamCreatedAt != nil {
			opts.StreamCreatedAt = *in.StreamCreatedAt
		}
		if in.SeenAt != nil {
			opts.SeenAt = *in.SeenAt
		}
	}
	client, err := s.streams(ctx, connectionID)
	if err != nil {
		select {
		case <-ctx.Done():
		case out <- item{err: err}:
		}
		return
	}
	for event, err := range client.FollowStream(ctx, in.Name, opts) {
		it := item{started: event.Started, message: event.Message, gap: event.Gap, err: err, sequence: event.Sequence}
		select {
		case <-ctx.Done():
			return
		case out <- it:
		}
	}
}

// resolveSettings takes what the request leaves out from the user settings; unreadable settings fall through to the
// server defaults. direct reports that the user reads streams without a consumer.
func (s *Service) resolveSettings(ctx context.Context, in *entities.LiveSubscribeRequest) (_ limits, direct bool) {
	cfg, err := s.settingsService.Get(ctx)
	if err != nil {
		cfg = &entities.UserSettings{}
	}
	live := cmp.Or(cfg.Live, &entities.LiveSettings{})
	messages := cmp.Or(cfg.Messages, &entities.MessageSettings{})
	defaultPayload := entities.DefaultMaxPayloadBytesInList

	applied := limits{
		maxDisplayRate:  *cmp.Or(in.MaxDisplayRate, live.MaxDisplayRate, new(int32(0))),
		maxPayloadBytes: *cmp.Or(messages.MaxPayloadBytesInList, &defaultPayload),
		detect:          messages.DetectsTypes(),
	}
	if in.MaxPayloadBytes != nil && *in.MaxPayloadBytes > 0 {
		applied.maxPayloadBytes = *in.MaxPayloadBytes
	}
	return applied, messages.FetchMethod != nil && *messages.FetchMethod == fetchMethodDirect
}
