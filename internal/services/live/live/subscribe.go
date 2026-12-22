// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	slogx "github.com/altessa-s/go-slogx"
)

// Subscribe runs one live subscription session; emit is invoked for every
// event (Batch/Stats/Error/ProtoReload) until ctx ends or emit errors.
func (s *Service) Subscribe(
	ctx context.Context,
	in *entities.LiveSubscribeRequest,
	emit func(*entities.LiveEvent) error,
) error {
	if err := validateSubscriptionTargets(in.Subscriptions); err != nil {
		return err
	}
	targets := dedupeSubscriptionTargets(in.Subscriptions)
	if len(targets) == 0 {
		return errs.ErrLiveNoSubscriptions
	}

	lost, err := s.natsService.ConnectionGone(ctx, in.ConnectionId)
	if err != nil {
		return err
	}
	sess := newSessionState(in.ConnectionId, lost)
	sess.exclude = in.ExcludeSubjects
	s.registerSession(sess)
	defer s.unregisterSession(sess)
	defer sess.endHolding()

	mode, maxDisplayRate, payloadCap, detect := s.resolveSettings(ctx)
	// A request cap overrides the user setting; 0 means omitted, not unlimited.
	if in.MaxPayloadBytes != nil && *in.MaxPayloadBytes > 0 {
		payloadCap = *in.MaxPayloadBytes
	}
	if in.MaxDisplayRate != nil {
		maxDisplayRate = *in.MaxDisplayRate
	}

	msgChan := make(chan *entities.NatsMessage, messageBufferSize)

	subscriptions, partialErrs, setupErr := s.startSubscriptions(ctx, in.ConnectionId, targets, mode, msgChan, sess)
	defer func() {
		for _, sub := range subscriptions {
			if sub != nil {
				_ = sub.Unsubscribe() //nolint:errcheck // best-effort teardown; peer disconnect is expected
			}
		}
	}()
	if setupErr != nil {
		return setupErr
	}

	for _, pe := range partialErrs {
		if err := emit(&entities.LiveEvent{Error: pe}); err != nil {
			return err
		}
	}
	if err := emit(&entities.LiveEvent{Stats: &entities.LiveStats{}}); err != nil {
		return err
	}

	limits := loopLimits{maxDisplayRate: maxDisplayRate, maxPayloadBytes: payloadCap, detect: detect}
	return s.runLoop(ctx, sess, msgChan, limits, emit)
}

// validateSubscriptionTargets rejects a malformed subject pattern before any NATS work happens.
func validateSubscriptionTargets(targets []*entities.LiveSubscriptionTarget) error {
	for _, target := range targets {
		if target == nil {
			continue
		}
		if err := natsutil.ValidateSubjectPattern(target.Subject); err != nil {
			return err
		}
	}
	return nil
}

// dedupeSubscriptionTargets drops exact duplicates and literal stream subjects covered by a wildcard of the same
// stream. Overlapping core subjects all stay: startSubscriptions hands each message to one of them.
func dedupeSubscriptionTargets(targets []*entities.LiveSubscriptionTarget) []*entities.LiveSubscriptionTarget {
	type targetKey struct {
		subject    string
		streamName string
	}

	seen := make(map[targetKey]bool, len(targets))
	out := make([]*entities.LiveSubscriptionTarget, 0, len(targets))
	for _, t := range targets {
		if t == nil || t.Subject == "" {
			continue
		}
		key := targetKey{subject: t.Subject, streamName: streamNameOf(t)}
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, t)
	}

	result := make([]*entities.LiveSubscriptionTarget, 0, len(out))
	for _, b := range out {
		if !coveredInStream(b, out) {
			result = append(result, b)
		}
	}
	return result
}

func coveredInStream(b *entities.LiveSubscriptionTarget, targets []*entities.LiveSubscriptionTarget) bool {
	if streamNameOf(b) == "" || !isLiteralSubject(b.Subject) {
		return false
	}
	for _, a := range targets {
		if a != b && !isLiteralSubject(a.Subject) && streamNameOf(a) == streamNameOf(b) && natsutil.MatchSubject(a.Subject, b.Subject) {
			return true
		}
	}
	return false
}

func streamNameOf(t *entities.LiveSubscriptionTarget) string {
	if t == nil || t.StreamName == nil {
		return ""
	}
	return *t.StreamName
}

// isLiteralSubject reports whether a validated subject contains no wildcard tokens.
func isLiteralSubject(subject string) bool {
	return !strings.ContainsAny(subject, "*>")
}

// resolveSettings reads SubscriptionMode, MaxDisplayRate, payload cap and type detection
// from settings; unreadable settings fall through to server defaults.
func (s *Service) resolveSettings(ctx context.Context) (mode string, maxDisplayRate, payloadCap int32, detect bool) {
	mode = subscriptionModeCoreNATS
	payloadCap = entities.DefaultMaxPayloadBytesInList
	cfg, err := s.settingsService.Get(ctx)
	if err != nil || cfg == nil {
		return mode, 0, payloadCap, true
	}
	if cfg.Live != nil {
		if cfg.Live.SubscriptionMode != nil {
			mode = *cfg.Live.SubscriptionMode
		}
		if cfg.Live.MaxDisplayRate != nil {
			maxDisplayRate = *cfg.Live.MaxDisplayRate
		}
	}
	if cfg.Messages != nil && cfg.Messages.MaxPayloadBytesInList != nil {
		payloadCap = *cfg.Messages.MaxPayloadBytesInList
	}
	return mode, maxDisplayRate, payloadCap, cfg.Messages.DetectsTypes()
}

const (
	liveErrSubscribeTargetFailed     = "SUBSCRIBE_TARGET_FAILED"
	liveErrSubscribePermissionDenied = "SUBSCRIBE_PERMISSION_DENIED"
)

func liveErrorFor(subject string, err error) *entities.LiveError {
	if permErr, ok := errors.AsType[*errs.NATSPermissionError](err); ok {
		return &entities.LiveError{
			Code:    liveErrSubscribePermissionDenied,
			Message: permErr.Error(),
			Access: &entities.AccessCheck{
				Status:    entities.AccessDenied,
				Operation: permErr.Operation,
				Subject:   permErr.Subject,
			},
		}
	}
	return &entities.LiveError{Code: liveErrSubscribeTargetFailed, Message: fmt.Sprintf("subject %q: %v", subject, err)}
}

// startSubscriptions resolves every target into concrete NATS subscriptions;
// it returns per-target failures as long as at least one target succeeds. When
// core subjects overlap, a message is delivered by the first live one that takes it.
func (s *Service) startSubscriptions(
	ctx context.Context,
	connectionID string,
	targets []*entities.LiveSubscriptionTarget,
	mode string,
	msgChan chan<- *entities.NatsMessage,
	sess *sessionState,
) ([]entities.Subscription, []*entities.LiveError, error) {
	var subs []entities.Subscription
	var partialErrs []*entities.LiveError
	var lastErr error
	var coreBefore []coreTarget
	for _, target := range targets {
		handler := s.buildMessageHandler(target.Subject, msgChan, sess)
		core := streamNameOf(target) == ""
		if core {
			earlier := slices.Clone(coreBefore)
			subject, deliver := target.Subject, handler
			handler = func(msg *entities.NatsMessage) {
				sess.markLive(subject)
				if len(earlier) == 0 {
					deliver(msg)
					return
				}
				sess.route(ctx, earlier, msg, deliver)
			}
		}
		targetSubs, err := s.subscribeTarget(ctx, connectionID, target, mode, handler, sess)
		if err != nil {
			sess.markSilent(target.Subject)
			partialErrs = append(partialErrs, liveErrorFor(target.Subject, err))
			lastErr = fmt.Errorf("subject %q: %w", target.Subject, err)
			continue
		}
		subs = append(subs, targetSubs...)
		if core {
			for _, sub := range targetSubs {
				coreBefore = append(coreBefore, coreTarget{subject: target.Subject, sub: sub})
			}
		}
	}

	if len(subs) == 0 {
		if lastErr != nil {
			return nil, nil, lastErr
		}
		return nil, nil, errs.ErrLiveNoSubscriptions
	}
	return subs, partialErrs, nil
}

// buildMessageHandler builds the per-target delivery callback. Internal subjects pass only when the
// target's own pattern names an internal namespace; muted subjects never reach the counters or the buffer.
func (s *Service) buildMessageHandler(
	targetSubject string,
	msgChan chan<- *entities.NatsMessage,
	sess *sessionState,
) entities.MessageHandler {
	return func(msg *entities.NatsMessage) {
		if !takesInternal(targetSubject, msg.Subject) || sess.excludes(msg.Subject) {
			return
		}
		sess.totalMessages.Add(1)
		size := int64(len(msg.Data))
		if sess.bufferedBytes.Add(size) > maxBufferedBytes {
			sess.bufferedBytes.Add(-size)
			sess.messagesDropped.Add(1)
			return
		}
		select {
		case msgChan <- msg:
		default:
			sess.bufferedBytes.Add(-size)
			sess.messagesDropped.Add(1)
		}
	}
}

func takesInternal(pattern, subject string) bool {
	return !natsutil.IsInternalSubject(subject) || natsutil.IsInternalSubject(pattern)
}

// subscribeTarget resolves a target into subscriptions: JetStream-ordered +
// StreamName yields one ordered sub, else one core-NATS sub per subject. A target
// narrower than its stream gets one sub for its own subject.
func (s *Service) subscribeTarget(
	ctx context.Context,
	connectionID string,
	target *entities.LiveSubscriptionTarget,
	mode string,
	handler entities.MessageHandler,
	sess *sessionState,
) ([]entities.Subscription, error) {
	streamName := streamNameOf(target)

	effectiveMode := s.resolveEffectiveMode(ctx, connectionID, streamName, mode)

	if effectiveMode == subscriptionModeJetStreamOrdered && streamName != "" {
		sub, err := s.natsService.SubscribeJetStream(
			ctx, connectionID, streamName, target.Subject, defaultDeliverPolicy, handler,
			func(err error) { sess.reportDenied(target.Subject, err) },
		)
		if err != nil {
			s.logger.Error("failed to subscribe via JetStream ordered consumer",
				slog.String("stream", streamName),
				slog.String("subject", target.Subject),
				slogx.Error(err))
			return nil, err
		}
		return []entities.Subscription{sub}, nil
	}

	subjects := []string{target.Subject}
	if streamName != "" {
		streamSubjects, err := s.natsService.GetStreamSubjects(ctx, connectionID, streamName)
		if err != nil {
			s.logger.Error("failed to get stream subjects",
				slog.String("stream", streamName),
				slogx.Error(err))
			return nil, err
		}
		if coversAll(target.Subject, streamSubjects) {
			subjects = streamSubjects
		} else if handler, err = withinStream(streamName, target.Subject, streamSubjects, handler); err != nil {
			return nil, err
		}
	}

	out := make([]entities.Subscription, 0, len(subjects))
	var lastErr error
	for _, subject := range subjects {
		onDenied := func(err error) { sess.reportDenied(subject, err) }
		sub, err := s.natsService.Subscribe(ctx, connectionID, subject, handler, onDenied)
		if err != nil {
			s.logger.Error("failed to subscribe",
				slog.String("subject", subject),
				slogx.Error(err))
			lastErr = err
			continue
		}
		out = append(out, sub)
	}
	if len(out) == 0 {
		return nil, lastErr
	}
	return out, nil
}

// coversAll reports whether subject takes everything the stream's subjects take.
func coversAll(subject string, streamSubjects []string) bool {
	return !slices.ContainsFunc(streamSubjects, func(s string) bool { return !natsutil.PatternCovers(subject, s) })
}

// withinStream limits deliver to messages the stream takes; a subject none of its subjects can match is an error, as
// it is for a JetStream consumer.
func withinStream(streamName, subject string, streamSubjects []string, deliver entities.MessageHandler) (entities.MessageHandler, error) {
	if !slices.ContainsFunc(streamSubjects, func(s string) bool { return natsutil.SubjectsCollide(s, subject) }) {
		return nil, &errs.NATSValidationError{Description: fmt.Sprintf("stream %q takes no message on subject %q", streamName, subject)}
	}
	return func(msg *entities.NatsMessage) {
		if slices.ContainsFunc(streamSubjects, func(s string) bool { return natsutil.MatchSubject(s, msg.Subject) }) {
			deliver(msg)
		}
	}, nil
}

// resolveEffectiveMode falls back to core NATS when a WorkQueue stream would
// be drained by a JS-Ordered (AckNone) consumer.
func (s *Service) resolveEffectiveMode(ctx context.Context, connectionID, streamName, mode string) string {
	if streamName == "" {
		return mode
	}
	info, err := s.natsService.GetStreamInfo(ctx, connectionID, streamName)
	if err != nil || info == nil {
		return mode
	}
	if info.Config.Retention == entities.RetentionWorkQueue {
		if mode != subscriptionModeJetStreamOrdered {
			return mode
		}
		s.logger.Warn("downgrading live subscription to core_nats: WorkQueue stream would be drained by a JS-Ordered consumer",
			slog.String("stream", streamName))
		return subscriptionModeCoreNATS
	}
	if mode == subscriptionModeCoreNATS && (info.Config.Mirror != nil || len(info.Config.Sources) > 0) {
		s.logger.Debug("upgrading live subscription to jetstream_ordered: the stream copies messages from other streams",
			slog.String("stream", streamName))
		return subscriptionModeJetStreamOrdered
	}
	return mode
}
