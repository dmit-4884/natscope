// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"fmt"
	"maps"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
)

// movingStream changes before every request of a read: the state a page begins with is out of date at once.
type movingStream struct {
	jetstream.Stream
	mu     sync.Mutex
	change func()
}

func (s *movingStream) move() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.change()
}

func (s *movingStream) CreateConsumer(ctx context.Context, cfg jetstream.ConsumerConfig) (jetstream.Consumer, error) {
	s.move()
	return s.Stream.CreateConsumer(ctx, cfg)
}

func (s *movingStream) GetMsg(ctx context.Context, seq uint64, opts ...jetstream.GetMsgOpt) (*jetstream.RawStreamMsg, error) {
	s.move()
	return s.Stream.GetMsg(ctx, seq, opts...)
}

// TestReadPage_AStreamThatGrows pages back from the middle of an old block below a gap while more messages than the block
// holds come on top.
func TestReadPage_AStreamThatGrows(t *testing.T) {
	t.Parallel()
	for _, method := range []string{fetchMethodConsumer, "direct"} {
		for _, filter := range []string{"", "s.a"} {
			t.Run(fmt.Sprintf("%s %q", method, filter), func(t *testing.T) {
				t.Parallel()
				_, url := jetStreamServer(t)
				js := rawJetStream(t, url)
				stored, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}, Storage: jetstream.MemoryStorage})
				require.NoError(t, err)
				publishNumbers(t, js, "s.a", 1, 300)
				publishNumbers(t, js, "s.gone", 1, 5000)
				require.NoError(t, stored.Purge(t.Context(), jetstream.WithPurgeSubject("s.gone")))
				publishNumbers(t, js, "s.a", 1, 10)
				info, err := stored.Info(t.Context())
				require.NoError(t, err)
				stream := &movingStream{Stream: stored, change: func() { publishNumbers(t, js, "s.a", 1, 150) }}
				if method == "direct" {
					stream.change = func() { publishNumbers(t, js, "s.a", 1, 5) }
				}

				read := pageRead{filter: filter, from: 200, want: 51, backward: true}
				page, err := dialClient(t, url).readPage(t.Context(), stream, info, method, read)

				require.NoError(t, err)
				want := run(150, 200)
				slices.Reverse(want)
				assert.Equal(t, want, sequences(page))
			})
		}
	}
}

// TestReadPage_WhatStaysIsSeenOnce walks a stream while messages come and go around the ones that stay.
func TestReadPage_WhatStaysIsSeenOnce(t *testing.T) {
	t.Parallel()
	for _, method := range []string{fetchMethodConsumer, "direct"} {
		for _, filter := range []string{"", "s.kept.*", "s.kept.1"} {
			for _, backward := range []bool{true, false} {
				t.Run(fmt.Sprintf("%s %q backward %v", method, filter, backward), func(t *testing.T) {
					t.Parallel()
					_, url := jetStreamServer(t)
					js := rawJetStream(t, url)
					stored, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}, Storage: jetstream.MemoryStorage})
					require.NoError(t, err)
					rng := rand.New(rand.NewPCG(1, 9))
					var kept, passing []uint64
					for seq := uint64(1); seq <= 2000; seq++ {
						subject := "s.passing"
						if rng.IntN(100) < 30 {
							subject = fmt.Sprintf("s.kept.%d", rng.IntN(3))
						}
						_, err := js.PublishAsync(subject, []byte("x"))
						require.NoError(t, err)
						switch {
						case subject == "s.passing":
							passing = append(passing, seq)
						case filter != "s.kept.1" || subject == filter:
							kept = append(kept, seq)
						}
					}
					<-js.PublishAsyncComplete()

					moves := 0
					stream := &movingStream{Stream: stored, change: func() {
						if moves++; method == "direct" && moves%5 != 0 {
							return // a read by number takes a request per message
						}
						publishNumbers(t, js, "s.passing", 1, 3)
						if len(passing) > 0 {
							at := rng.IntN(len(passing))
							_ = stored.DeleteMsg(t.Context(), passing[at])
							passing = slices.Delete(passing, at, at+1)
						}
						if moves == 40 || method == "direct" && moves == 500 {
							assert.NoError(t, stored.Purge(t.Context(), jetstream.WithPurgeSubject("s.passing")))
						}
					}}
					c := dialClient(t, url)
					const limit = 40
					var seen []uint64
					for from := uint64(0); ; {
						info, err := stored.Info(t.Context())
						require.NoError(t, err)
						page, err := c.readPage(t.Context(), stream, info, method, pageRead{filter: filter, from: from, want: limit + 1, backward: backward})
						require.NoError(t, err)
						seqs := sequences(page)
						seen = append(seen, seqs[:min(limit, len(seqs))]...)
						if len(seqs) <= limit || !backward && seqs[limit-1] >= kept[len(kept)-1] {
							break
						}
						from = seqs[limit]
					}

					slices.Sort(seen)
					assert.Equal(t, slices.Compact(slices.Clone(seen)), seen, "a message came twice")
					seen = slices.DeleteFunc(seen, func(seq uint64) bool { _, stays := slices.BinarySearch(kept, seq); return !stays })
					assert.Equal(t, kept, seen)
				})
			}
		}
	}
}

// TestGetMessages_RandomStreamsReadLikeAPlainWalk compares pages and scans of streams of every shape with the list of
// what they hold.
func TestGetMessages_RandomStreamsReadLikeAPlainWalk(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	js := rawJetStream(t, url)
	c := dialClient(t, url)
	for seed := range uint64(8) {
		rng := rand.New(rand.NewPCG(seed, 7))
		name := fmt.Sprintf("R%d", seed)
		stream, subjects := randomStream(t, js, rng, name)
		info, err := stream.Info(t.Context())
		require.NoError(t, err)
		for _, filter := range []string{"", ">", name + ".common", name + ".some.*", name + ".some.3", name + ".none"} {
			var want []uint64
			for seq := info.State.FirstSeq; seq <= info.State.LastSeq; seq++ {
				if subjectTaken(filter, subjects[seq]) {
					want = append(want, seq)
				}
			}
			for _, method := range []string{fetchMethodConsumer, "direct"} {
				label := fmt.Sprintf("%s %s %q", name, method, filter)
				limit := []int{7, 50, 500}[rng.IntN(3)]
				start := info.State.FirstSeq + rng.Uint64N(info.State.LastSeq-info.State.FirstSeq+2)
				at, found := slices.BinarySearch(want, start)

				opts := entities.GetMessagesOptions{Limit: limit, FetchMethod: method, SubjectFilter: filter, StartSeq: start, Direction: entities.DirectionForward}
				assert.Equal(t, append([]uint64{}, want[at:]...), readPages(t, c, name, opts), "%s forward by %d from %d", label, limit, start)

				if found {
					at++
				}
				newestFirst := append([]uint64{}, want[:at]...)
				slices.Reverse(newestFirst)
				opts.Direction = entities.DirectionBackward
				assert.Equal(t, newestFirst, readPages(t, c, name, opts), "%s backward by %d from %d", label, limit, start)

				scan := entities.ScanOptions{FromSeq: start, ToSeq: info.State.LastSeq, SubjectFilter: filter, FetchMethod: method}
				at, _ = slices.BinarySearch(want, start)
				assert.ElementsMatch(t, want[at:], sequences(scanAll(t, c, name, scan)), "%s scan from %d", label, start)
			}
		}
	}
}

func subjectTaken(filter, subject string) bool {
	prefix, any := strings.CutSuffix(filter, "*")
	return subject != "" && (filter == "" || filter == ">" || filter == subject || any && strings.HasPrefix(subject, prefix))
}

// randomStream creates a stream of blocks and gaps with single messages missing, and returns the subject of each message
// it holds.
func randomStream(t *testing.T, js jetstream.JetStream, rng *rand.Rand, name string) (jetstream.Stream, map[uint64]string) {
	t.Helper()
	cfg := jetstream.StreamConfig{Name: name, Subjects: []string{name + ".>"}, Storage: jetstream.MemoryStorage, AllowDirect: rng.IntN(2) == 0}
	switch rng.IntN(4) {
	case 0:
		cfg.Retention = jetstream.WorkQueuePolicy
	case 1:
		cfg.MaxConsumers = 1
	default:
	}
	if rng.IntN(3) == 0 {
		cfg.FirstSeq = 1 + rng.Uint64N(1<<40)
	}
	stream, err := js.CreateStream(t.Context(), cfg)
	require.NoError(t, err)
	seq, subjects := max(cfg.FirstSeq, 1), map[uint64]string{}
	for block := range 2 + rng.IntN(4) {
		count, gap := []int{1, 20, 90, 250}[rng.IntN(4)], block%2 == 1
		if gap {
			count *= 5
		}
		for range count {
			subject := name + ".gone"
			if !gap {
				if subject = name + ".common"; rng.IntN(100) < 20 {
					subject = fmt.Sprintf("%s.some.%d", name, rng.IntN(9))
				}
				subjects[seq] = subject
			}
			_, err := js.PublishAsync(subject, []byte("x"))
			require.NoError(t, err)
			seq++
		}
	}
	<-js.PublishAsyncComplete()
	require.NoError(t, stream.Purge(t.Context(), jetstream.WithPurgeSubject(name+".gone")))
	stored := slices.Sorted(maps.Keys(subjects))
	for range rng.IntN(60) {
		seq := stored[rng.IntN(len(stored))]
		_ = stream.DeleteMsg(t.Context(), seq) // twice for some, and the second time fails
		delete(subjects, seq)
	}
	return stream, subjects
}
