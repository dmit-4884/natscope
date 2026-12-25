// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"encoding/json"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/messagefilter"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"

	corestrings "github.com/altessa-s/go-atlas-core/text/strings"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
)

// item is one thing a source hands to its session, in order; exactly one of started, message, gap and err is set.
type item struct {
	started *entities.LiveStarted
	message *entities.NatsMessage
	gap     *entities.LiveGap
	err     error

	// sequence is the last sequence of the stream dealt with, this item included; 0 without a stream.
	sequence uint64
}

// limits are what a session applies to its messages.
type limits struct {
	maxDisplayRate  int32
	maxPayloadBytes int32
	detect          bool
}

// session is one Subscribe call. Every message goes the same way: the filter, then the display rate, then the batch. A
// message that does not make it is counted, and one over the rate leaves a gap in its place.
type session struct {
	service      *Service
	connectionID string
	limits       limits
	matcher      *messagefilter.Matcher
	emit         func(*entities.LiveEvent) error
	listener     *listener // nil for a stream

	// reloaded holds the causes, as bits, of a decoder that is out of date.
	reloaded atomic.Uint32

	decoder  protosvc.Decoder
	rate     *displayRate
	speed    speedMeter
	counters entities.LiveCounters
	entries  []entities.LiveEntry
	linkDown bool
	// seenAt is when the link was last up.
	seenAt time.Time
}

// run passes on what comes from source until ctx ends, the source fails, or one of the ends closes.
func (s *session) run(ctx context.Context, source <-chan item, connectionGone, takenOver <-chan struct{}) error {
	s.decoder = s.service.protoService.NewDecoder(ctx, s.limits.detect)
	s.rate = newDisplayRate(s.limits.maxDisplayRate)

	batchTicker := time.NewTicker(batchInterval)
	defer batchTicker.Stop()
	statsTicker := time.NewTicker(statsInterval)
	defer statsTicker.Stop()

	var denials <-chan *entities.LiveError
	if s.listener != nil {
		denials = s.listener.denials
	}
	// WebKit hands a page the first piece of a large event and keeps the rest until more data arrives, so an event without
	// content follows the last batch of a burst.
	trailing := false
	quiet := true // nothing came since the last batch tick
	startedAt, lastTick := time.Now(), time.Now()

	for {
		select {
		case <-ctx.Done():
			_ = s.flush() //nolint:errcheck // best-effort flush; the client may be gone
			return nil

		case <-connectionGone:
			_ = s.flush() //nolint:errcheck // best-effort flush
			return errs.ErrLiveConnectionLost

		case <-takenOver:
			_ = s.flush() //nolint:errcheck // best-effort flush
			return errs.ErrLiveTakenOver

		case denied := <-denials:
			if err := s.emit(&entities.LiveEvent{Error: denied}); err != nil {
				return err
			}

		case now := <-statsTicker.C:
			s.speed.tick(now.Sub(lastTick))
			lastTick = now
			if err := s.sendStats(); err != nil {
				return err
			}

		case now := <-batchTicker.C:
			if quiet || now.Sub(startedAt) > catchUpLimit {
				s.speed.started = true
			}
			quiet = true
			if trailing && len(s.entries) == 0 {
				trailing = false
				if err := s.emit(&entities.LiveEvent{}); err != nil {
					return err
				}
			}
			trailing = trailing || len(s.entries) > 0
			if err := s.flush(); err != nil {
				return err
			}
			if err := s.checkLink(); err != nil {
				return err
			}
			if err := s.reloadDecoder(ctx); err != nil {
				return err
			}

		case it := <-source:
			quiet = false
			if err := s.take(ctx, it); err != nil {
				return err
			}
		}
	}
}

func (s *session) take(ctx context.Context, it item) error {
	switch {
	case it.err != nil:
		_ = s.flush() //nolint:errcheck // the error of the source says more
		return it.err
	case it.started != nil:
		if err := s.flush(); err != nil {
			return err
		}
		return s.emit(&entities.LiveEvent{Started: it.started})
	case it.gap != nil:
		s.counters.Received += it.gap.Count
		s.counters.Skipped += it.gap.Count
		s.entries = append(s.entries, entities.LiveEntry{Gap: it.gap})
	default:
		if err := s.reloadDecoder(ctx); err != nil {
			return err
		}
		s.takeMessage(ctx, it.message)
	}
	if it.sequence > 0 {
		s.counters.Sequence = it.sequence
	}
	if len(s.entries) >= maxBatchSize {
		return s.flush()
	}
	return nil
}

func (s *session) takeMessage(ctx context.Context, msg *entities.NatsMessage) {
	s.counters.Received++
	s.speed.add(len(msg.Data))

	var decoding *entities.DecodeResult
	decoded := false
	decode := func() json.RawMessage {
		decoding, decoded = s.decoder.Decode(ctx, msg.Subject, msg.Data), true
		if decoding == nil {
			return nil
		}
		return decoding.Decoded
	}
	if !s.matcher.Headers(msg.Header) || !s.matcher.Payload(msg.Data, msg.DetectContentType(), decode) {
		s.counters.Filtered++
		return
	}
	if !s.rate.allow(msg.Timestamp) {
		s.counters.Skipped++
		s.skip(msg)
		return
	}
	if !decoded {
		decode()
	}
	shown := &entities.LiveMessage{NatsMessage: *msg, OriginalSize: len(msg.Data), Decoding: decoding}
	truncateLiveMessage(shown, int(s.limits.maxPayloadBytes))
	s.entries = append(s.entries, entities.LiveEntry{Message: shown})
}

// skip leaves a gap for a message over the display rate, one gap for a run of them.
func (s *session) skip(msg *entities.NatsMessage) {
	var gap *entities.LiveGap
	if n := len(s.entries); n > 0 {
		gap = s.entries[n-1].Gap
	}
	if gap == nil || gap.Reason != entities.LiveGapDisplayRate {
		gap = &entities.LiveGap{Reason: entities.LiveGapDisplayRate}
		s.entries = append(s.entries, entities.LiveEntry{Gap: gap})
	}
	gap.Count++
	if msg.Sequence != nil {
		if gap.FromSequence == 0 {
			gap.FromSequence = *msg.Sequence
		}
		gap.ToSequence = *msg.Sequence
	}
}

func (s *session) flush() error {
	if len(s.entries) == 0 {
		return nil
	}
	batch := &entities.LiveBatch{Entries: s.entries, Counters: s.counters}
	s.entries = nil
	return s.emit(&entities.LiveEvent{Batch: batch})
}

// sendStats goes out every second even when nothing changed: by the silence a client tells that natscope hangs.
func (s *session) sendStats() error {
	if err := s.flush(); err != nil {
		return err
	}
	if !s.linkDown {
		s.seenAt = time.Now()
	}
	messages, bytes := s.speed.speed()
	return s.emit(&entities.LiveEvent{Stats: &entities.LiveStats{
		Counters: s.counters, MessagesPerSecond: messages, BytesPerSecond: bytes, SeenAt: s.seenAt,
	}})
}

func (s *session) checkLink() error {
	down := s.service.natsService.LinkDown(s.connectionID)
	if s.listener != nil {
		s.listener.arrivals.check(down, s.listener.dropped())
	}
	if down == s.linkDown {
		return nil
	}
	s.linkDown = down
	return s.emit(&entities.LiveEvent{Connection: &entities.LiveConnection{Connected: !down}})
}

func (s *session) markReloaded(cause entities.LiveReloadCause) { s.reloaded.Or(1 << cause) }

// reloadDecoder makes a new decoder once the schemas or the mappings have changed, and tells the client why.
func (s *session) reloadDecoder(ctx context.Context) error {
	causes := s.reloaded.Swap(0)
	if causes == 0 {
		return nil
	}
	s.decoder = s.service.protoService.NewDecoder(ctx, s.limits.detect)
	if err := s.flush(); err != nil {
		return err
	}
	for _, cause := range []entities.LiveReloadCause{entities.LiveReloadSchemas, entities.LiveReloadMappings} {
		if causes&(1<<cause) == 0 {
			continue
		}
		if err := s.emit(&entities.LiveEvent{Reload: &entities.LiveReload{Cause: cause}}); err != nil {
			return err
		}
	}
	return nil
}

// truncateLiveMessage caps the payload to maxBytes and leaves a preview of decoded JSON over the cap; the full message is
// still in its stream.
func truncateLiveMessage(lm *entities.LiveMessage, maxBytes int) {
	if maxBytes <= 0 {
		return
	}
	if len(lm.NatsMessage.Data) > maxBytes {
		lm.NatsMessage.Data = clipBytes(lm.NatsMessage.Data, maxBytes)
		lm.Truncated = true
	}
	if lm.Decoding != nil && len(lm.Decoding.Decoded) > maxBytes {
		lm.Decoding.Decoded = protoschema.PreviewJSON(lm.Decoding.Decoded)
		lm.Truncated = true
	}
}

// clipBytes returns the start of data in at most limit bytes. It ends before a character that does not fit: the UI takes
// text with half a character at its end for binary data. The result shares no memory with data.
func clipBytes(data []byte, limit int) []byte {
	start := data[:min(len(data), limit+utf8.UTFMax)]
	return []byte(corestrings.TruncateBytes(string(start), limit, ""))
}
