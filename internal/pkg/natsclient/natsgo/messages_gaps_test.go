// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
)

// gapStream creates stream name that holds #1, a few messages after a gap of 20,000 and a few after a gap of 12,000. It
// returns their sequences on every subject and on name.kept.a, and a time within the first gap.
func gapStream(t *testing.T, js jetstream.JetStream, cfg jetstream.StreamConfig) (all, some []uint64, inGap time.Time) {
	t.Helper()
	cfg.Subjects, cfg.Storage = []string{cfg.Name + ".>"}, jetstream.MemoryStorage
	stream, err := js.CreateStream(t.Context(), cfg)
	require.NoError(t, err)
	if cfg.Retention == jetstream.InterestPolicy {
		_, err = stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: "worker", AckPolicy: jetstream.AckExplicitPolicy})
		require.NoError(t, err)
	}
	keep := func(subjects ...string) {
		for _, subject := range subjects {
			ack, err := js.Publish(t.Context(), cfg.Name+".kept."+subject, []byte("kept"))
			require.NoError(t, err)
			all = append(all, ack.Sequence)
			if subject == "a" {
				some = append(some, ack.Sequence)
			}
		}
	}
	keep("a")
	time.Sleep(10 * time.Millisecond)
	inGap = time.Now()
	time.Sleep(10 * time.Millisecond)
	publishNumbers(t, js, cfg.Name+".done", 1, 20_000)
	keep("a", "b", "a", "a")
	publishNumbers(t, js, cfg.Name+".done", 1, 12_000)
	keep("b", "a", "b")
	require.NoError(t, stream.Purge(t.Context(), jetstream.WithPurgeSubject(cfg.Name+".done")))
	return all, some, inGap
}

// readPages reads page after page until the last one, and fails when a page that is not the last one is not full.
func readPages(t *testing.T, c *Client, stream string, opts entities.GetMessagesOptions) []uint64 {
	t.Helper()
	seqs := []uint64{}
	for {
		page, err := c.GetMessages(t.Context(), stream, opts)
		require.NoError(t, err)
		seqs = append(seqs, browseSeqs(page)...)
		if !page.HasMore {
			assert.Zero(t, page.NextSeq)
			return seqs
		}
		require.Len(t, page.Messages, opts.Limit, "more messages remain, so the page is full")
		opts.StartSeq, opts.StartTime = page.NextSeq, nil
	}
}

func TestGetMessages_ReachesEveryMessageAcrossAGap(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	js := rawJetStream(t, url)
	c := dialClient(t, url)
	for name, cfg := range map[string]jetstream.StreamConfig{
		"LIMITS":   {},
		"DIRECT":   {AllowDirect: true},
		"QUEUE":    {Retention: jetstream.WorkQueuePolicy},
		"INTEREST": {Retention: jetstream.InterestPolicy},
	} {
		cfg.Name = name
		all, some, inGap := gapStream(t, js, cfg)
		for _, method := range []string{fetchMethodConsumer, "direct"} {
			for filter, want := range map[string][]uint64{"": all, ">": all, name + ".kept.a": some, name + ".kept.*": all, name + ".*.a": some, name + ".none": {}} {
				for _, limit := range []int{1, 3, 50} {
					t.Run(fmt.Sprintf("%s %s %q by %d", name, method, filter, limit), func(t *testing.T) {
						opts := entities.GetMessagesOptions{Limit: limit, FetchMethod: method, SubjectFilter: filter, Direction: entities.DirectionForward}
						assert.Equal(t, want, readPages(t, c, name, opts), "forward")

						opts.StartSeq = 5000
						after := want[min(1, len(want)):]
						assert.Equal(t, after, readPages(t, c, name, opts), "forward from a number in the gap")

						opts.StartSeq, opts.StartTime = 0, &inGap
						assert.Equal(t, after, readPages(t, c, name, opts), "forward from a time in the gap")

						newestFirst := slices.Clone(want)
						slices.Reverse(newestFirst)
						opts.StartTime, opts.Direction = nil, entities.DirectionBackward
						assert.Equal(t, newestFirst, readPages(t, c, name, opts), "backward")

						opts.StartSeq = 5000
						assert.Equal(t, want[:min(1, len(want))], readPages(t, c, name, opts), "backward from a number in the gap")
					})
				}
			}
			t.Run(name+" "+method+" scan", func(t *testing.T) {
				for filter, want := range map[string][]uint64{"": all, name + ".kept.a": some, name + ".*.a": some} {
					opts := entities.ScanOptions{FromSeq: 1, ToSeq: all[len(all)-1], SubjectFilter: filter, FetchMethod: method}
					assert.Equal(t, want, sequences(scanAll(t, c, name, opts)))
					opts.FromSeq, opts.ToSeq = want[0]+1, want[len(want)-1]-1
					assert.Equal(t, want[1:len(want)-1], sequences(scanAll(t, c, name, opts)))
				}
			})
		}
	}
	info, err := js.Stream(t.Context(), "INTEREST")
	require.NoError(t, err)
	assert.Equal(t, uint64(8), info.CachedInfo().State.Msgs, "reading takes nothing from the stream")
	assert.Equal(t, 1, info.CachedInfo().State.Consumers)
}

// TestGetMessages_AGapCostsNoRequestPerSequence counts what a page across a gap of 20,000 messages takes.
func TestGetMessages_AGapCostsNoRequestPerSequence(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	js := rawJetStream(t, url)
	c := dialClient(t, url)
	for name, retention := range map[string]jetstream.RetentionPolicy{"LIMITS": jetstream.LimitsPolicy, "QUEUE": jetstream.WorkQueuePolicy} {
		all, _, _ := gapStream(t, js, jetstream.StreamConfig{Name: name, Retention: retention})
		for _, method := range []string{fetchMethodConsumer, "direct"} {
			for _, filter := range []string{"", name + ".kept.>"} {
				for _, direction := range []entities.Direction{entities.DirectionBackward, entities.DirectionForward} {
					before := c.conn.Stats()
					page, err := c.GetMessages(t.Context(), name, entities.GetMessagesOptions{Limit: 50, FetchMethod: method, SubjectFilter: filter, Direction: direction})
					require.NoError(t, err)
					assert.Len(t, page.Messages, len(all))
					assert.Less(t, c.conn.Stats().OutMsgs-before.OutMsgs, uint64(300), "%s %s %q %s", name, method, filter, direction)
				}
			}
		}
	}
}

// TestGetMessages_ALaterPageReadsNothingNewer counts what the server sends for the first page of a filtered list and
// for the twentieth.
func TestGetMessages_ALaterPageReadsNothingNewer(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	js := rawJetStream(t, url)
	c := dialClient(t, url)
	_, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}, Storage: jetstream.MemoryStorage})
	require.NoError(t, err)
	for i := range 40_000 {
		subject := "s.busy"
		if i%20 == 0 {
			subject = "s.rare"
		}
		_, err = js.PublishAsync(subject, []byte("x"))
		require.NoError(t, err)
	}
	<-js.PublishAsyncComplete()

	for _, method := range []string{fetchMethodConsumer, "direct"} {
		opts := entities.GetMessagesOptions{Limit: 50, FetchMethod: method, SubjectFilter: "s.rare"}
		for number := range 20 {
			before := c.conn.Stats()
			page, err := c.GetMessages(t.Context(), "S", opts)
			require.NoError(t, err)
			require.Len(t, page.Messages, 50)
			assert.Less(t, c.conn.Stats().InMsgs-before.InMsgs, uint64(300), "%s page %d", method, number+1)
			opts.StartSeq = page.NextSeq
		}
	}
}

func TestGetMessages_ADensePageReadsNoMoreThanItShows(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	js := rawJetStream(t, url)
	c := dialClient(t, url)
	stream, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}, Storage: jetstream.MemoryStorage})
	require.NoError(t, err)
	publishNumbers(t, js, "s.a", 1, 5000)

	for _, deleted := range []uint64{0, 4990} {
		if deleted > 0 {
			require.NoError(t, stream.DeleteMsg(t.Context(), deleted))
		}
		for _, method := range []string{fetchMethodConsumer, "direct"} {
			for _, direction := range []entities.Direction{entities.DirectionBackward, entities.DirectionForward} {
				opts := entities.GetMessagesOptions{Limit: 50, FetchMethod: method, Direction: direction}
				for range 3 {
					before := c.conn.Stats()
					page, err := c.GetMessages(t.Context(), "S", opts)
					require.NoError(t, err)
					require.Len(t, page.Messages, 50)
					after := c.conn.Stats()
					assert.LessOrEqual(t, after.InMsgs-before.InMsgs, uint64(60), "%s %s", method, direction)
					opts.StartSeq = page.NextSeq
				}
			}
		}
	}
}
