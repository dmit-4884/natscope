// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"sync/atomic"
	"testing"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// sparseStream answers a read with the first of its sequences at or after the one asked for.
type sparseStream struct {
	jetstream.Stream
	seqs     []uint64
	requests atomic.Int64
}

func (s *sparseStream) GetMsg(ctx context.Context, seq uint64, _ ...jetstream.GetMsgOpt) (*jetstream.RawStreamMsg, error) {
	s.requests.Add(1)
	at, _ := slices.BinarySearch(s.seqs, seq)
	if at == len(s.seqs) {
		return nil, jetstream.ErrMsgNotFound
	}
	return &jetstream.RawStreamMsg{Sequence: s.seqs[at]}, ctx.Err()
}

func run(from, to uint64) []uint64 {
	seqs := make([]uint64, 0, to-from+1)
	for seq := from; seq <= to; seq++ {
		seqs = append(seqs, seq)
	}
	return seqs
}

func scattered(rng *rand.Rand, last uint64, count int) []uint64 {
	seqs := []uint64{1, last}
	for range count {
		seqs = append(seqs, rng.Uint64N(last)+1)
	}
	slices.Sort(seqs)
	return slices.Compact(seqs)
}

func TestNumberReader_ReadsTheSameAsAWalkOverEveryMessage(t *testing.T) {
	t.Parallel()
	rng := rand.New(rand.NewPCG(1, 2))
	const far = 3_000_000
	streams := map[string][]uint64{
		"one message":          {7},
		"dense":                run(1, 2000),
		"a stuck message":      {1, far},
		"a tail after a gap":   append([]uint64{1, 2, 3}, run(far, far+700)...),
		"a head before a gap":  append(run(1, 700), far, far+1),
		"a cluster in the gap": slices.Concat([]uint64{1}, run(far/2, far/2+900), []uint64{far}),
		"clusters":             slices.Concat(run(1, 90), run(5000, 5004), run(90_000, 90_300), run(far, far+20)),
		"scattered":            scattered(rng, far, 900),
		"every other":          slices.DeleteFunc(run(1, 3000), func(seq uint64) bool { return seq%2 == 0 }),
		"far numbers":          {math.MaxInt64 - 5_000_000, math.MaxInt64 - 9, math.MaxInt64 - 1},
	}
	for name, seqs := range streams {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			first, last := seqs[0], seqs[len(seqs)-1]
			starts := []uint64{first, last, first + (last-first)/2, seqs[len(seqs)/2], seqs[len(seqs)/3] + 1}
			for _, known := range []bool{true, false} {
				for _, want := range []int{1, 2, 51, 501} {
					for _, start := range starts {
						at, found := slices.BinarySearch(seqs, start)
						newer := seqs[at:]
						newer = newer[:min(want, len(newer))]
						if found {
							at++
						}
						older := slices.Clone(seqs[max(at-want, 0):at])
						slices.Reverse(older)
						label := fmt.Sprintf("%d from %d, total known: %v", want, start, known)

						reader := func() (*numberReader, *sparseStream) {
							stream := &sparseStream{seqs: seqs}
							r := (&Client{}).readByNumber(stream, streamInfo(first, last, uint64(len(seqs))), "", payloadCut{}.stored)
							if !known {
								r.total = 0
							}
							return r, stream
						}
						r, stream := reader()
						backward, err := r.backward(t.Context(), r.first, start, want, r.window(want))
						require.NoError(t, err)
						require.Equal(t, older, sequences(backward), "backward, %s", label)
						assert.Less(t, stream.requests.Load(), int64(500+3*want), "backward, %s", label)

						r, stream = reader()
						forward := []uint64{}
						for msg, err := range r.forward(t.Context(), start, math.MaxUint64, want, want, r.window(want)) {
							require.NoError(t, err)
							forward = append(forward, msg.Sequence)
						}
						require.Equal(t, newer, forward, "forward, %s", label)
						assert.Less(t, stream.requests.Load(), int64(500+3*want), "forward, %s", label)
					}
				}
			}
		})
	}
}

func TestNumberReader_ADensePageTakesARequestPerMessage(t *testing.T) {
	t.Parallel()
	for _, want := range []int{51, 501} {
		stream := &sparseStream{seqs: run(1, 100_000)}
		r := (&Client{}).readByNumber(stream, streamInfo(1, 100_000, 100_000), "", payloadCut{}.stored)
		messages, err := r.backward(t.Context(), r.first, 100_000, want, r.window(want))
		require.NoError(t, err)
		assert.Len(t, messages, want)
		for range r.forward(t.Context(), 1, math.MaxUint64, want, want, r.window(want)) {
		}
		assert.Equal(t, int64(2*want), stream.requests.Load())
	}
}
