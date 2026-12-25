// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"encoding/base64"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// distant forwards a TCP port so that a round trip through it takes that long.
func distant(t *testing.T, upstream string, roundTrip time.Duration) string {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = lis.Close() })
	type part struct {
		due  time.Time
		data []byte
	}
	forward := func(dst, src net.Conn) {
		parts := make(chan part, 1<<12)
		go func() {
			defer close(parts)
			for {
				buf := make([]byte, 32<<10)
				n, err := src.Read(buf)
				if n > 0 {
					parts <- part{due: time.Now().Add(roundTrip / 2), data: buf[:n]}
				}
				if err != nil {
					return
				}
			}
		}()
		for p := range parts {
			time.Sleep(time.Until(p.due))
			if _, err := dst.Write(p.data); err != nil {
				break
			}
		}
		_ = dst.Close()
	}
	go func() {
		for {
			client, err := lis.Accept()
			if err != nil {
				return
			}
			srv, err := net.Dial("tcp", upstream)
			if err != nil {
				_ = client.Close()
				return
			}
			go forward(srv, client)
			go forward(client, srv)
		}
	}()
	return "nats://" + lis.Addr().String()
}

// writeHistory writes 64 revisions of key k to a new bucket, one after another in bucket "together" and among those of
// other keys in the others.
func writeHistory(t *testing.T, js jetstream.JetStream, bucket string) (want []string) {
	t.Helper()
	kv, err := js.CreateKeyValue(t.Context(), jetstream.KeyValueConfig{Bucket: bucket, History: 64, Storage: jetstream.MemoryStorage})
	require.NoError(t, err)
	for i := range 70 {
		value := fmt.Sprint(i)
		_, err = kv.PutString(t.Context(), "k", value)
		require.NoError(t, err)
		if i >= 70-64 {
			want = append(want, value)
		}
		if bucket != "together" && i%5 == 0 {
			publishNumbers(t, js, fmt.Sprintf("$KV.%s.other%d", bucket, i), 1, 40)
		}
	}
	return want
}

func historyValues(t *testing.T, entries []entities.KVEntry) []string {
	t.Helper()
	values := make([]string, 0, len(entries))
	for _, entry := range entries {
		value, err := base64.StdEncoding.DecodeString(entry.Value)
		require.NoError(t, err)
		values = append(values, string(value))
	}
	return values
}

func TestGetKVKeyHistory_OpensOverASlowLink(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	js := rawJetStream(t, url)
	want := map[string][]string{"together": writeHistory(t, js, "together"), "among": writeHistory(t, js, "among")}

	for _, roundTrip := range []time.Duration{50 * time.Millisecond, 150 * time.Millisecond, 300 * time.Millisecond} {
		t.Run(roundTrip.String(), func(t *testing.T) {
			t.Parallel()
			c := dialClient(t, distant(t, strings.TrimPrefix(url, "nats://"), roundTrip))
			for bucket, values := range want {
				start := time.Now()
				entries, err := c.GetKVKeyHistory(t.Context(), bucket, "k")
				require.NoError(t, err)
				assert.Equal(t, values, historyValues(t, entries), "every revision, the oldest first")
				assert.Less(t, time.Since(start), 32*roundTrip, "%s: fewer round trips than revisions", bucket)
			}
		})
	}
}

func TestGetKVKeyHistory_NeedsNoConsumer(t *testing.T) {
	t.Parallel()
	c, admin := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{
		Allow: []string{">"}, Deny: []string{"$JS.API.CONSUMER.>"},
	}})
	want := writeHistory(t, admin, "together")

	entries, err := c.GetKVKeyHistory(t.Context(), "together", "k")
	require.NoError(t, err)
	assert.Equal(t, want, historyValues(t, entries))
	_, err = c.GetKVKeyHistory(t.Context(), "together", "none")
	require.ErrorIs(t, err, errs.ErrKeyNotFound)
}
