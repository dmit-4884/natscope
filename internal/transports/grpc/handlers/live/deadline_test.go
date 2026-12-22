// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"bufio"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const testWriteLimit = 300 * time.Millisecond

// startLimited serves handler behind limitWrites over HTTP/1.1 and cleartext HTTP/2.
func startLimited(t *testing.T, handler http.HandlerFunc) *httptest.Server {
	t.Helper()
	srv := httptest.NewUnstartedServer(limitWrites(handler, testWriteLimit))
	srv.Config.Protocols = new(http.Protocols)
	srv.Config.Protocols.SetHTTP1(true)
	srv.Config.Protocols.SetUnencryptedHTTP2(true)
	srv.Start()
	t.Cleanup(srv.Close)
	return srv
}

func clientFor(t *testing.T, http2 bool) *http.Client {
	t.Helper()
	transport := &http.Transport{Protocols: new(http.Protocols)}
	transport.Protocols.SetHTTP1(!http2)
	transport.Protocols.SetUnencryptedHTTP2(http2)
	t.Cleanup(transport.CloseIdleConnections)
	return &http.Client{Transport: transport}
}

// TestLimitWrites_EndsAStalledStream checks that the handler returns, with its context canceled, once the client has
// stopped reading for longer than the limit.
func TestLimitWrites_EndsAStalledStream(t *testing.T) {
	t.Parallel()
	for name, http2 := range map[string]bool{"HTTP/1.1": false, "HTTP/2": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ended := make(chan error, 1)
			srv := startLimited(t, func(w http.ResponseWriter, r *http.Request) {
				chunk := make([]byte, 64<<10)
				for r.Context().Err() == nil {
					if _, err := w.Write(chunk); err != nil {
						break
					}
					w.(http.Flusher).Flush() //nolint:errcheck // limitedWriter implements it
				}
				select {
				case <-r.Context().Done():
					ended <- nil
				case <-time.After(time.Second):
					ended <- errors.New("the context of the request goes on")
				}
			})

			resp, err := clientFor(t, http2).Get(srv.URL)
			require.NoError(t, err)
			defer resp.Body.Close()

			select {
			case err := <-ended:
				assert.NoError(t, err)
			case <-time.After(10 * testWriteLimit):
				t.Fatal("the handler still writes to a client that does not read")
			}
		})
	}
}

// TestLimitWrites_KeepsAnIdleStream checks that a stream without writes outlives the limit.
func TestLimitWrites_KeepsAnIdleStream(t *testing.T) {
	t.Parallel()
	for name, http2 := range map[string]bool{"HTTP/1.1": false, "HTTP/2": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv := startLimited(t, func(w http.ResponseWriter, _ *http.Request) {
				for _, line := range []string{"first\n", "second\n"} {
					_, _ = w.Write([]byte(line))
					w.(http.Flusher).Flush() //nolint:errcheck // limitedWriter implements it
					time.Sleep(3 * testWriteLimit)
				}
			})

			resp, err := clientFor(t, http2).Get(srv.URL)
			require.NoError(t, err)
			defer resp.Body.Close()
			lines := bufio.NewScanner(resp.Body)
			var got []string
			for lines.Scan() {
				got = append(got, lines.Text())
			}
			require.NoError(t, lines.Err())
			assert.Equal(t, []string{"first", "second"}, got)
		})
	}
}
