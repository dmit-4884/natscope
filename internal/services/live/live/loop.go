// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"time"
	"unicode/utf8"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"

	corestrings "github.com/altessa-s/go-atlas-core/text/strings"
)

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
		lm.Decoding.Decoded = protoutils.PreviewJSON(lm.Decoding.Decoded)
		lm.Truncated = true
	}
}

// clipBytes returns the start of data in at most limit bytes. It ends before a character that does not fit: the UI takes
// text with half a character at its end for binary data. The result shares no memory with data.
func clipBytes(data []byte, limit int) []byte {
	start := data[:min(len(data), limit+utf8.UTFMax)]
	return []byte(corestrings.TruncateBytes(string(start), limit, ""))
}

type loopLimits struct {
	maxDisplayRate  int32
	maxPayloadBytes int32
	detect          bool
}

// runLoop is the core event loop; it rate-limits, decodes, and batches
// messages. ctx cancellation triggers a final flush before returning.
func (s *Service) runLoop(
	ctx context.Context,
	sess *sessionState,
	msgChan <-chan *entities.NatsMessage,
	limits loopLimits,
	emit func(*entities.LiveEvent) error,
) error {
	maxDisplayRate, maxPayloadBytes := limits.maxDisplayRate, limits.maxPayloadBytes
	batchTicker := time.NewTicker(batchInterval)
	defer batchTicker.Stop()
	statsTicker := time.NewTicker(statsInterval)
	defer statsTicker.Stop()

	batch := make([]*entities.LiveMessage, 0, maxBatchSize)
	// WebKit hands a page the first piece of a large event and keeps the rest until more data arrives, so an event without
	// content follows the last batch of a burst.
	trailing := false

	var lastMsgCount int64
	linkDown := false
	lastTime := time.Now()
	warmup := true // skip first stats tick to avoid burst spike

	// Token-bucket state. Refilled at maxDisplayRate tokens/sec, capped at
	// maxDisplayRate (1-second burst).
	var tokenBucket float64
	var lastRefill time.Time
	if maxDisplayRate > 0 {
		tokenBucket = float64(maxDisplayRate)
		lastRefill = time.Now()
	}

	decoder := s.protoService.NewDecoder(ctx, limits.detect)
	subjectCounts := make(map[string]int64)

	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		trailing = true
		ev := &entities.LiveEvent{Batch: &entities.LiveBatch{Messages: batch}}
		batch = make([]*entities.LiveMessage, 0, maxBatchSize)
		return emit(ev)
	}

	// resetDecoderIfDirty makes a new decoder after a proto reload and notifies the client.
	// It runs per message and per stats tick.
	resetDecoderIfDirty := func() error {
		if !sess.decoderDirty.CompareAndSwap(1, 0) {
			return nil
		}
		decoder = s.protoService.NewDecoder(ctx, limits.detect)
		return emit(&entities.LiveEvent{ProtoReload: &entities.LiveProtoReload{}})
	}

	for {
		select {
		case <-ctx.Done():
			_ = flush() //nolint:errcheck // best-effort flush during shutdown; peer disconnect is expected
			return nil

		case <-sess.lost:
			_ = flush() //nolint:errcheck // best-effort flush
			return errs.ErrLiveConnectionLost

		case denied := <-sess.denials:
			if err := emit(&entities.LiveEvent{Error: denied}); err != nil {
				return err
			}

		case <-statsTicker.C:
			if err := resetDecoderIfDirty(); err != nil {
				return err
			}

			now := time.Now()
			current := sess.totalMessages.Load()

			if warmup {
				warmup = false
				lastMsgCount = current
				lastTime = now
				continue
			}

			elapsed := now.Sub(lastTime).Seconds()
			var msgPerSec int64
			if elapsed > 0 {
				msgPerSec = int64(float64(current-lastMsgCount) / elapsed)
			}
			lastMsgCount = current
			lastTime = now

			ev := &entities.LiveEvent{
				Stats: &entities.LiveStats{
					TotalMessages:     current,
					MessagesPerSecond: msgPerSec,
					SubjectCounts:     subjectCounts,
					MessagesDropped:   sess.messagesDropped.Load(),
				},
			}
			if err := emit(ev); err != nil {
				return err
			}

		case <-batchTicker.C:
			if trailing && len(batch) == 0 {
				trailing = false
				if err := emit(&entities.LiveEvent{}); err != nil {
					return err
				}
			}
			if err := flush(); err != nil {
				return err
			}
			if down := s.natsService.LinkDown(sess.connectionID); down != linkDown {
				linkDown = down
				if err := emit(&entities.LiveEvent{Connection: &entities.LiveConnection{Connected: !down}}); err != nil {
					return err
				}
			}

		case msg := <-msgChan:
			sess.bufferedBytes.Add(-int64(len(msg.Data)))
			if _, tracked := subjectCounts[msg.Subject]; tracked || len(subjectCounts) < maxSubjectCardinality {
				subjectCounts[msg.Subject]++
			}

			if maxDisplayRate > 0 {
				now := time.Now()
				elapsed := now.Sub(lastRefill).Seconds()
				lastRefill = now
				tokenBucket += elapsed * float64(maxDisplayRate)
				maxTokens := float64(maxDisplayRate)
				if tokenBucket > maxTokens {
					tokenBucket = maxTokens
				}
				if tokenBucket < 1.0 {
					sess.messagesDropped.Add(1)
					continue
				}
				tokenBucket -= 1.0
			}

			// Capture the pre-truncate byte count; the converter reads OriginalSize
			// so wire DataSize reflects what was published, not the truncated slice.
			lm := &entities.LiveMessage{NatsMessage: *msg, OriginalSize: len(msg.Data)}

			if err := resetDecoderIfDirty(); err != nil {
				return err
			}
			lm.Decoding = decoder.Decode(ctx, msg.Subject, msg.Data)
			truncateLiveMessage(lm, int(maxPayloadBytes))

			batch = append(batch, lm)
			if len(batch) >= maxBatchSize {
				if err := flush(); err != nil {
					return err
				}
			}
		}
	}
}
