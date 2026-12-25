// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package messages

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"iter"
	"slices"
	"strings"
	"testing"
	"time"
	"unsafe"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"
	"github.com/dmit-4884/natscope/internal/services/nats/clienttest"

	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
)

// fakeClock advances by step every time a scanned message is read.
type fakeClock struct {
	now  time.Time
	step time.Duration
}

func (c *fakeClock) Now() time.Time { return c.now }

// fakeStream is a stream of sequences first..last minus deleted; every match-th sequence carries "needle".
type fakeStream struct {
	natsclient.StreamReader
	first, last uint64
	deleted     map[uint64]bool
	match       uint64
	clock       *fakeClock
	size        int
	onYield     func(*entities.Message)
	// setup is what each scan costs before its first message, as a consumer create or a first fetch does.
	setup time.Duration
	// lostAt is the sequence at which the server goes away, once.
	lostAt uint64
}

func (f *fakeStream) has(seq uint64) bool { return seq >= f.first && seq <= f.last && !f.deleted[seq] }

func (f *fakeStream) matches(seq uint64) bool { return f.has(seq) && seq%f.match == 0 }

func (f *fakeStream) GetStreamInfo(context.Context, string) (*entities.StreamInfo, error) {
	return &entities.StreamInfo{State: &entities.StreamState{Msgs: f.last - f.first + 1, FirstSeq: f.first, LastSeq: f.last}}, nil
}

func (f *fakeStream) ScanMessages(ctx context.Context, _ string, opts entities.ScanOptions) iter.Seq2[*entities.Message, error] {
	return func(yield func(*entities.Message, error) bool) {
		f.clock.now = f.clock.now.Add(f.setup)
		for seq := opts.FromSeq; seq <= opts.ToSeq; seq++ {
			if err := ctx.Err(); err != nil {
				yield(nil, err)
				return
			}
			if !f.has(seq) {
				continue
			}
			if seq == f.lostAt {
				f.lostAt = 0
				yield(nil, errs.ErrNATSConnectionClosed)
				return
			}
			f.clock.now = f.clock.now.Add(f.clock.step)
			payload := "hay"
			if seq%f.match == 0 {
				payload = "needle"
			}
			raw := []byte(payload + strings.Repeat(" ", max(f.size-len(payload), 0)))
			msg := &entities.Message{Sequence: seq, Subject: "s", DataBase64: base64.StdEncoding.EncodeToString(raw), DataSize: len(raw)}
			if f.onYield != nil {
				f.onYield(msg)
			}
			if !yield(msg, nil) {
				return
			}
		}
	}
}

type noCodec struct{ protosvc.Codec }

func (noCodec) NewDecoder(context.Context, bool) protosvc.Decoder { return fixedDecoder("") }

type noSettings struct{ settingssvc.Service }

func (noSettings) Get(context.Context) (*entities.UserSettings, error) {
	return nil, errors.New("no settings")
}

func (noSettings) DetectsTypes(context.Context) bool { return true }

var errStopped = errors.New("stopped by the client")

type runResult struct {
	matches []uint64
	resume  uint64
	done    *entities.MessageSearchDone
	stopped bool
}

// runSearch runs one search; stopAfter > 0 makes the client hang up at that progress event, as Stop does.
func runSearch(t *testing.T, s *Service, req entities.MessageSearchRequest, stopAfter int) runResult {
	t.Helper()
	var res runResult
	progressEvents := 0
	err := s.Search(t.Context(), &req, func(ev *entities.MessageSearchEvent) error {
		switch {
		case ev.Matches != nil:
			for _, m := range ev.Matches {
				res.matches = append(res.matches, m.Sequence)
			}
		case ev.Progress != nil:
			res.resume = ev.Progress.ResumeSeq
			progressEvents++
			if stopAfter > 0 && progressEvents == stopAfter {
				return errStopped
			}
		case ev.Done != nil:
			res.done = ev.Done
		}
		return nil
	})
	if errors.Is(err, errStopped) {
		res.stopped = true
		return res
	}
	require.NoError(t, err)
	return res
}

// searchAll follows the client through Stop and "Search further" until the search completes.
func searchAll(t *testing.T, s *Service, req entities.MessageSearchRequest, stopAt func(run int) int) []uint64 {
	t.Helper()
	var all []uint64
	for run := range 1000 {
		res := runSearch(t, s, req, stopAt(run))
		all = append(all, res.matches...)
		var next uint64
		switch {
		case res.stopped:
			next = res.resume
		case res.done.NextSeq != 0:
			next = res.done.NextSeq
		default:
			return all
		}
		require.NotZero(t, next, "run %d stopped without a place to resume", run)
		req.CursorSeq = new(next)
	}
	t.Fatal("the search never completed")
	return nil
}

func expectedMatches(f *fakeStream, backward bool) []uint64 {
	var want []uint64
	for seq := f.first; seq <= f.last; seq++ {
		if f.matches(seq) {
			want = append(want, seq)
		}
	}
	if backward {
		slices.Reverse(want)
	}
	return want
}

func newFakeSearch(t *testing.T, f *fakeStream) *Service {
	t.Helper()
	clock := f.clock
	previous := searchClock
	searchClock = clock.Now
	t.Cleanup(func() { searchClock = previous })
	return New(clienttest.Always[natsclient.StreamReader](f), noCodec{}, noSettings{})
}

func TestSearchStopAndSearchFurtherNeitherSkipsNorRepeats(t *testing.T) {
	deleted := map[uint64]bool{}
	for seq := uint64(1500); seq < 1700; seq++ {
		deleted[seq] = true
	}
	for _, dir := range []entities.Direction{"backward", "forward"} {
		for stopAt := 1; stopAt <= 12; stopAt++ {
			t.Run(fmt.Sprintf("%s stop at progress %d", dir, stopAt), func(t *testing.T) {
				f := &fakeStream{first: 101, last: 6000, deleted: deleted, match: 7, clock: &fakeClock{now: time.Unix(0, 0), step: 40 * time.Millisecond}}
				s := newFakeSearch(t, f)

				got := searchAll(t, s, entities.MessageSearchRequest{Direction: dir, Text: "needle"}, func(run int) int {
					if run%2 == 0 {
						return stopAt
					}
					return 0
				})

				assert.Equal(t, expectedMatches(f, dir == "backward"), got)
			})
		}
	}
}

// TestSearchKeepsWhatItFoundBeforeTheServerWentAway goes on from where the run failed, as "Try again" does.
func TestSearchKeepsWhatItFoundBeforeTheServerWentAway(t *testing.T) {
	for _, dir := range []entities.Direction{"backward", "forward"} {
		t.Run(string(dir), func(t *testing.T) {
			f := &fakeStream{first: 1, last: 6000, match: 7, lostAt: 3001, clock: &fakeClock{now: time.Unix(0, 0), step: time.Microsecond}}
			want := expectedMatches(f, dir == "backward")
			s := newFakeSearch(t, f)
			var found []uint64
			var resume uint64
			req := entities.MessageSearchRequest{Direction: dir, Text: "needle"}
			err := s.Search(t.Context(), &req, func(ev *entities.MessageSearchEvent) error {
				for _, m := range ev.Matches {
					found = append(found, m.Sequence)
				}
				if ev.Progress != nil {
					resume = ev.Progress.ResumeSeq
				}
				return nil
			})
			require.ErrorIs(t, err, errs.ErrNATSConnectionClosed)
			if dir == "forward" {
				assert.Len(t, found, 3000/7, "every match read before the end was sent")
				assert.Equal(t, uint64(3001), resume)
			}

			req.CursorSeq = &resume
			rest := searchAll(t, s, req, func(int) int { return 0 })

			assert.Equal(t, want, append(found, rest...))
		})
	}
}

func TestSearchBudgetsBoundEveryRun(t *testing.T) {
	for _, dir := range []entities.Direction{"backward", "forward"} {
		t.Run(string(dir)+" time", func(t *testing.T) {
			f := &fakeStream{first: 1, last: 400_000, match: 997, clock: &fakeClock{now: time.Unix(0, 0), step: 1500 * time.Microsecond}}
			s := newFakeSearch(t, f)
			started := f.clock.now

			res := runSearch(t, s, entities.MessageSearchRequest{Direction: dir, Text: "needle"}, 0)

			assert.Equal(t, entities.SearchStopTimeLimit, res.done.Reason)
			assert.LessOrEqual(t, f.clock.now.Sub(started), searchMaxDuration+2*time.Second)
		})
		t.Run(string(dir)+" scanned", func(t *testing.T) {
			f := &fakeStream{first: 1, last: 400_000, match: 997, clock: &fakeClock{now: time.Unix(0, 0), step: time.Microsecond}}
			s := newFakeSearch(t, f)

			res := runSearch(t, s, entities.MessageSearchRequest{Direction: dir, Text: "needle"}, 0)

			assert.Equal(t, entities.SearchStopScanLimit, res.done.Reason)
			assert.LessOrEqual(t, res.done.Scanned, uint64(searchMaxScanned))
		})
		t.Run(string(dir)+" continues to the end without gaps", func(t *testing.T) {
			f := &fakeStream{first: 1, last: 250_000, match: 997, clock: &fakeClock{now: time.Unix(0, 0), step: 200 * time.Microsecond}}
			s := newFakeSearch(t, f)

			got := searchAll(t, s, entities.MessageSearchRequest{Direction: dir, Text: "needle"}, func(int) int { return 0 })

			assert.Equal(t, expectedMatches(f, dir == "backward"), got)
		})
	}
}

func TestSearchBackwardSlowFirstWindowKeepsTheTimeBudget(t *testing.T) {
	slow := func() *fakeStream {
		return &fakeStream{first: 1, last: 3000, match: 7, clock: &fakeClock{now: time.Unix(0, 0), step: 100 * time.Millisecond}}
	}
	t.Run("one run", func(t *testing.T) {
		f := slow()
		s := newFakeSearch(t, f)
		started := f.clock.now

		res := runSearch(t, s, entities.MessageSearchRequest{Direction: "backward", Text: "needle"}, 0)

		assert.Equal(t, entities.SearchStopTimeLimit, res.done.Reason)
		assert.LessOrEqual(t, f.clock.now.Sub(started), searchMaxDuration+2*time.Second)
		assert.NotEmpty(t, res.matches)
	})
	t.Run("continues to the end without gaps", func(t *testing.T) {
		f := slow()
		s := newFakeSearch(t, f)

		got := searchAll(t, s, entities.MessageSearchRequest{Direction: "backward", Text: "needle"}, func(int) int { return 0 })

		assert.Equal(t, expectedMatches(f, true), got)
	})
}

func TestSearchBackwardReadsFastPastASlowStartOfEachWindow(t *testing.T) {
	for _, setup := range []time.Duration{500 * time.Millisecond, 1500 * time.Millisecond, 3 * time.Second} {
		t.Run(setup.String(), func(t *testing.T) {
			f := &fakeStream{first: 1, last: 400_000, match: 997, setup: setup, clock: &fakeClock{now: time.Unix(0, 0), step: 100 * time.Microsecond}}
			s := newFakeSearch(t, f)
			started := f.clock.now

			res := runSearch(t, s, entities.MessageSearchRequest{Direction: "backward", Text: "needle"}, 0)

			assert.GreaterOrEqual(t, res.done.Scanned, uint64(20_000))
			assert.LessOrEqual(t, f.clock.now.Sub(started), searchMaxDuration+setup+2*time.Second)
		})
	}
}

func TestSearchProgressNamesWhereToResumeFromTheStart(t *testing.T) {
	f := &fakeStream{first: 1, last: 5000, match: 7, clock: &fakeClock{now: time.Unix(0, 0), step: time.Millisecond}}
	s := newFakeSearch(t, f)

	back := runSearch(t, s, entities.MessageSearchRequest{Direction: "backward", Text: "needle", CursorSeq: new(uint64(4000))}, 1)
	assert.Equal(t, uint64(4000), back.resume)

	fwd := runSearch(t, s, entities.MessageSearchRequest{Direction: "forward", Text: "needle", CursorSeq: new(uint64(1200))}, 1)
	assert.Equal(t, uint64(1200), fwd.resume)
}

func TestSearchBackwardDoesNotHoldWholePayloadsOfAWindow(t *testing.T) {
	const limit = 1024
	type held struct {
		msg      *entities.Message
		original *byte
	}
	var seen []held
	var oversized []uint64
	f := &fakeStream{first: 1, last: 600, match: 1, size: 64 << 10, clock: &fakeClock{now: time.Unix(0, 0), step: time.Microsecond}}
	f.onYield = func(next *entities.Message) {
		for _, h := range seen {
			if len(h.msg.DataBase64) > limit*2 || unsafe.StringData(h.msg.DataBase64) == h.original {
				oversized = append(oversized, h.msg.Sequence)
			}
		}
		seen = append(seen, held{msg: next, original: unsafe.StringData(next.DataBase64)})
	}
	s := newFakeSearch(t, f)

	res := runSearch(t, s, entities.MessageSearchRequest{Direction: "backward", Text: "needle", MaxPayloadBytes: new(int32(limit))}, 0)

	assert.Len(t, res.matches, searchMaxMatches)
	assert.Empty(t, oversized, "a match waiting for its window keeps only the trimmed payload")
}

// The count is what the next run does not read again: the runs of one search add up to the messages of the stream.
func TestSearchCountsEveryMessageOnce(t *testing.T) {
	for _, tt := range []struct {
		name string
		step time.Duration
	}{
		{name: "stopped by the count", step: time.Microsecond},
		{name: "stopped by the time", step: 700 * time.Microsecond},
	} {
		for _, dir := range []entities.Direction{"backward", "forward"} {
			t.Run(tt.name+" "+string(dir), func(t *testing.T) {
				f := &fakeStream{first: 1, last: 120_000, match: 200_000, clock: &fakeClock{now: time.Unix(0, 0), step: tt.step}}
				s := newFakeSearch(t, f)
				req := entities.MessageSearchRequest{Direction: dir, Text: "needle"}

				var total uint64
				at := uint64(0) // the messages before the next one, in reading order
				for {
					res := runSearch(t, s, req, 0)
					total += res.done.Scanned
					if res.done.NextSeq == 0 {
						break
					}
					passed := res.done.NextSeq - 1
					if dir == "backward" {
						passed = f.last - res.done.NextSeq
					}
					assert.Equal(t, passed-at, res.done.Scanned)
					at, req.CursorSeq = passed, new(res.done.NextSeq)
				}
				assert.Equal(t, f.last, total)
			})
		}
	}
}

type detectingCodec struct {
	protosvc.Codec
	made   int
	detect bool
}

func (c *detectingCodec) NewDecoder(_ context.Context, detect bool) protosvc.Decoder {
	c.made++
	c.detect = detect
	return fixedDecoder(`{"status":"ORDER_STATUS_NEW"}`)
}

func TestSearchDecodesAsThePageDoes(t *testing.T) {
	f := &fakeStream{first: 1, last: 50, match: 1000, clock: &fakeClock{now: time.Unix(0, 0), step: time.Millisecond}}
	codec := &detectingCodec{}
	previous := searchClock
	searchClock = f.clock.Now
	t.Cleanup(func() { searchClock = previous })
	s := New(clienttest.Always[natsclient.StreamReader](f), codec, noSettings{})

	res := runSearch(t, s, entities.MessageSearchRequest{Direction: "forward", Text: "ORDER_STATUS_NEW"}, 0)

	assert.Len(t, res.matches, 50)
	assert.True(t, codec.detect, "a detected type is searched too")
	assert.Equal(t, 1, codec.made, "a run resolves its schemas once")
}
