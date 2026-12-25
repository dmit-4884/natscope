// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// fragileClient is a client whose server can go silent, with stall, and then away, with cut. Its calls wait for the server
// for grace.
func fragileClient(t *testing.T, url string, grace time.Duration) (c *Client, stall *stallProxy, cut *switchProxy) {
	t.Helper()
	stall = newStallProxy(t, strings.TrimPrefix(url, "nats://"))
	cut = newSwitchProxy(t, strings.TrimPrefix(stall.url, "nats://"))
	dialer := NewDialer()
	dialer.linkGrace = grace
	dialed, err := dialer.Dial(t.Context(), &entities.SavedConnection{
		URLs:       []string{cut.url},
		Connection: &entities.ConnectionConfig{ConnectTimeout: new(500 * time.Millisecond)},
		Reconnect:  &entities.ReconnectConfig{ReconnectWait: new(50 * time.Millisecond)},
	})
	require.NoError(t, err)
	t.Cleanup(dialed.Close)
	c, ok := dialed.(*Client)
	require.True(t, ok)
	return c, stall, cut
}

// storeLetters stores 300 messages in the stream LETTERS and 20 revisions of a key beside others in the bucket kv.
func storeLetters(t *testing.T, url string) {
	t.Helper()
	js := dialClient(t, url).jetStream
	_, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "LETTERS", Subjects: []string{"letters.*"}, AllowDirect: true})
	require.NoError(t, err)
	kv, err := js.CreateKeyValue(t.Context(), jetstream.KeyValueConfig{Bucket: "kv", History: 20})
	require.NoError(t, err)
	for i := range 300 {
		_, err := js.Publish(t.Context(), fmt.Sprintf("letters.%d", i%3), []byte("x"))
		require.NoError(t, err)
	}
	for i := range 20 {
		_, err := kv.PutString(t.Context(), "key", fmt.Sprint(i))
		require.NoError(t, err)
		_, err = kv.PutString(t.Context(), fmt.Sprintf("other-%d", i), "x")
		require.NoError(t, err)
	}
}

func scanLetters(ctx context.Context, c *Client, method string) (read int, err error) {
	for _, err := range c.ScanMessages(ctx, "LETTERS", entities.ScanOptions{FromSeq: 1, ToSeq: 300, FetchMethod: method}) {
		if err != nil {
			return read, err
		}
		read++
	}
	return read, nil
}

// TestClient_ReadsSayAtOnceThatTheServerIsGone loses the server while a read waits for its answer.
func TestClient_ReadsSayAtOnceThatTheServerIsGone(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	storeLetters(t, url)

	page := func(ctx context.Context, c *Client, opts entities.GetMessagesOptions) error {
		_, err := c.GetMessages(ctx, "LETTERS", opts)
		return err
	}
	for name, read := range map[string]func(ctx context.Context, c *Client) error{
		"search through a consumer": func(ctx context.Context, c *Client) error {
			_, err := scanLetters(ctx, c, fetchMethodConsumer)
			return err
		},
		"search by number": func(ctx context.Context, c *Client) error {
			_, err := scanLetters(ctx, c, "direct")
			return err
		},
		"filtered page through a consumer": func(ctx context.Context, c *Client) error {
			return page(ctx, c, entities.GetMessagesOptions{SubjectFilter: "letters.1", FetchMethod: fetchMethodConsumer})
		},
		"filtered page by number": func(ctx context.Context, c *Client) error {
			return page(ctx, c, entities.GetMessagesOptions{SubjectFilter: "letters.1", FetchMethod: "direct"})
		},
		"page of an export": func(ctx context.Context, c *Client) error {
			return page(ctx, c, entities.GetMessagesOptions{Direction: entities.DirectionForward, StartSeq: 1, Limit: 200})
		},
		"time through a consumer": func(ctx context.Context, c *Client) error {
			_, err := c.SeqAtTime(ctx, "LETTERS", fetchMethodConsumer, time.Now().Add(-time.Hour))
			return err
		},
		"time by number": func(ctx context.Context, c *Client) error {
			_, err := c.SeqAtTime(ctx, "LETTERS", "direct", time.Now().Add(-time.Hour))
			return err
		},
		"count of a purge": func(ctx context.Context, c *Client) error {
			_, err := c.CountPurge(ctx, "LETTERS", entities.StreamPurgeRequest{Filter: "letters.1", Sequence: 200})
			return err
		},
		"history of a key": func(ctx context.Context, c *Client) error {
			_, err := c.GetKVKeyHistory(ctx, "kv", "key")
			return err
		},
		"list of keys": func(ctx context.Context, c *Client) error {
			_, err := c.ListKVKeys(ctx, "kv", entities.KVKeysQuery{})
			return err
		},
	} {
		// The server goes silent before the first answer, or in the middle of them.
		for when, silentAfter := range map[string]time.Duration{"at the start": 0, "on the way": 3 * time.Millisecond} {
			t.Run(name+", "+when, func(t *testing.T) {
				t.Parallel()
				c, stall, cut := fragileClient(t, url, 10*time.Millisecond)
				t.Cleanup(stall.gate.Unlock)
				if silentAfter == 0 {
					stall.gate.Lock()
				} else {
					time.AfterFunc(silentAfter, stall.gate.Lock)
				}
				ended := make(chan error, 1)
				go func() { ended <- read(t.Context(), c) }()
				time.Sleep(200 * time.Millisecond)
				cut.cutLinks()

				select {
				case err := <-ended:
					if silentAfter > 0 && err == nil {
						return // it was through before the server went silent
					}
					require.ErrorIs(t, err, errs.ErrNATSConnectionClosed)
				case <-time.After(8 * time.Second): // each request on its own waits for 10 seconds or more
					t.Fatal("still waits for a server that has gone")
				}
			})
		}
	}
}

// TestClient_AReadOutlivesAShortBreak loses the link in the middle of a read and gets it back before the read gives up.
func TestClient_AReadOutlivesAShortBreak(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	storeLetters(t, url)
	c, stall, cut := fragileClient(t, url, time.Minute)

	read := 0
	for _, err := range c.ScanMessages(t.Context(), "LETTERS", entities.ScanOptions{FromSeq: 1, ToSeq: 300, FetchMethod: "direct"}) {
		require.NoError(t, err)
		if read++; read > 1 {
			continue
		}
		stall.gate.Lock()
		time.AfterFunc(200*time.Millisecond, cut.cutLinks)
		time.AfterFunc(700*time.Millisecond, func() {
			stall.gate.Unlock()
			cut.restore()
		})
	}
	assert.Equal(t, 300, read)
}

// TestObjectStream_SaysThatTheServerIsGone loses the server in the middle of an upload that goes on sending.
func TestObjectStream_SaysThatTheServerIsGone(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	js := dialClient(t, url).jetStream
	_, err := js.CreateObjectStore(t.Context(), jetstream.ObjectStoreConfig{Bucket: "BIG"})
	require.NoError(t, err)
	stream, err := js.Stream(t.Context(), "OBJ_BIG")
	require.NoError(t, err)
	c, _, cut := fragileClient(t, url, time.Minute)
	content := &cutReader{left: 200, cutAt: 190, cut: func() {
		// With the first chunks confirmed, nats.go holds back all the client sends ahead, which is more than it takes.
		require.Eventually(t, func() bool {
			info, err := stream.Info(t.Context())
			return err == nil && info.State.Msgs == 9
		}, 10*time.Second, 5*time.Millisecond)
		cut.cutLinks()
	}}

	_, err = c.PutObjectStream(t.Context(), "BIG", entities.ObjectMeta{Name: "o"}, content, -1)

	require.ErrorIs(t, err, errs.ErrNATSConnectionClosed)
}

// cutReader gives left chunks and calls cut before the one that leaves cutAt.
type cutReader struct {
	left, cutAt int
	cut         func()
}

func (r *cutReader) Read(p []byte) (int, error) {
	if r.left == 0 {
		return 0, io.EOF
	}
	if r.left--; r.left == r.cutAt {
		r.cut()
	}
	return len(p), nil
}
