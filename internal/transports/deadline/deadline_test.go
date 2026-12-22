// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package deadline

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const testLimit = 300 * time.Millisecond

// startServer serves handler over HTTP/1.1 and cleartext HTTP/2.
func startServer(t *testing.T, handler http.Handler) *httptest.Server {
	t.Helper()
	srv := httptest.NewUnstartedServer(handler)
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

// TestWrites_EndsAStalledStream checks that the handler returns, with its context canceled, once the client has
// stopped reading for longer than the limit.
func TestWrites_EndsAStalledStream(t *testing.T) {
	t.Parallel()
	for name, http2 := range map[string]bool{"HTTP/1.1": false, "HTTP/2": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ended := make(chan error, 1)
			srv := startServer(t, Writes(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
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
			}), testLimit))

			resp, err := clientFor(t, http2).Get(srv.URL)
			require.NoError(t, err)
			defer resp.Body.Close()

			select {
			case err := <-ended:
				assert.NoError(t, err)
			case <-time.After(10 * testLimit):
				t.Fatal("the handler still writes to a client that does not read")
			}
		})
	}
}

// TestWrites_KeepsAnIdleStream checks that a stream without writes outlives the limit.
func TestWrites_KeepsAnIdleStream(t *testing.T) {
	t.Parallel()
	for name, http2 := range map[string]bool{"HTTP/1.1": false, "HTTP/2": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			srv := startServer(t, Writes(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				for _, line := range []string{"first\n", "second\n"} {
					_, _ = w.Write([]byte(line))
					w.(http.Flusher).Flush() //nolint:errcheck // limitedWriter implements it
					time.Sleep(3 * testLimit)
				}
			}), testLimit))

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

// upload sends body as the request to srv and returns the answer.
func upload(t *testing.T, http2 bool, url string, body io.Reader) <-chan error {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPut, url, body)
	require.NoError(t, err)
	client := clientFor(t, http2)
	done := make(chan error, 1)
	go func() {
		resp, err := client.Do(req)
		if err == nil {
			_ = resp.Body.Close()
		}
		done <- err
	}()
	return done
}

// TestReads_EndsAStalledUpload checks that a read fails once the client has sent nothing for longer than the limit, and
// that an upload with shorter pauses arrives.
func TestReads_EndsAStalledUpload(t *testing.T) {
	t.Parallel()
	for name, http2 := range map[string]bool{"HTTP/1.1": false, "HTTP/2": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			type result struct {
				content string
				err     error
			}
			read := make(chan result, 1)
			srv := startServer(t, Reads(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				content, err := io.ReadAll(r.Body)
				read <- result{string(content), err}
			}), testLimit))

			slow, feed := io.Pipe()
			done := upload(t, http2, srv.URL, slow)
			for range 4 {
				_, err := feed.Write([]byte("part "))
				require.NoError(t, err)
				time.Sleep(testLimit / 2)
			}
			require.NoError(t, feed.Close())
			assert.Equal(t, result{content: "part part part part "}, <-read)
			require.NoError(t, <-done)

			stalled, feed := io.Pipe()
			t.Cleanup(func() { _ = feed.Close() })
			start := time.Now()
			upload(t, http2, srv.URL, stalled)
			_, err := feed.Write([]byte("part"))
			require.NoError(t, err)
			select {
			case got := <-read:
				require.ErrorIs(t, got.err, ErrClientStalled)
				assert.Equal(t, "part", got.content)
				assert.GreaterOrEqual(t, time.Since(start), testLimit)
			case <-time.After(10 * testLimit):
				t.Fatal("the handler still waits for a client that does not send")
			}
		})
	}
}

// TestReads_EndWithTheRequest cancels the context every request descends from, as a shutdown does.
func TestReads_EndWithTheRequest(t *testing.T) {
	t.Parallel()
	for name, http2 := range map[string]bool{"HTTP/1.1": false, "HTTP/2": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			base, cancel := context.WithCancel(t.Context())
			t.Cleanup(cancel)
			started, read := make(chan struct{}, 1), make(chan error, 1)
			srv := httptest.NewUnstartedServer(Reads(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				started <- struct{}{}
				_, err := io.ReadAll(r.Body)
				read <- err
			}), time.Hour))
			srv.Config.Protocols = new(http.Protocols)
			srv.Config.Protocols.SetHTTP1(true)
			srv.Config.Protocols.SetUnencryptedHTTP2(true)
			srv.Config.BaseContext = func(net.Listener) context.Context { return base }
			srv.Start()
			t.Cleanup(srv.Close)

			stalled, feed := io.Pipe()
			t.Cleanup(func() { _ = feed.Close() })
			upload(t, http2, srv.URL, stalled)
			_, err := feed.Write([]byte("part"))
			require.NoError(t, err)
			<-started
			cancel()

			select {
			case err := <-read:
				require.ErrorIs(t, err, context.Canceled)
			case <-time.After(5 * time.Second):
				t.Fatal("the read goes on")
			}
		})
	}
}

// TestReads_KeepsAnIdleRequest checks that the limit counts reads only, not the time a handler takes between them.
func TestReads_KeepsAnIdleRequest(t *testing.T) {
	t.Parallel()
	for name, http2 := range map[string]bool{"HTTP/1.1": false, "HTTP/2": true} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			ended := make(chan error, 1)
			srv := startServer(t, Reads(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
				_, err := io.ReadFull(r.Body, make([]byte, len("part")))
				time.Sleep(2 * testLimit)
				_, restErr := io.ReadAll(r.Body)
				time.Sleep(2 * testLimit)
				ended <- errors.Join(err, restErr, r.Context().Err())
			}), testLimit))

			body, feed := io.Pipe()
			t.Cleanup(func() { _ = feed.Close() })
			done := upload(t, http2, srv.URL, body)
			_, err := feed.Write([]byte("part"))
			require.NoError(t, err)
			time.Sleep(2 * testLimit)
			_, err = feed.Write([]byte("rest"))
			require.NoError(t, err)
			require.NoError(t, feed.Close())
			assert.NoError(t, <-ended)
			assert.NoError(t, <-done)
		})
	}
}

// deadlineCounter is a response that counts the read deadlines it is given.
type deadlineCounter struct {
	http.ResponseWriter
	set int
}

func (c *deadlineCounter) SetReadDeadline(time.Time) error {
	c.set++
	return nil
}

// TestReads_LeaveTheResponseOfAnEndedRequestAlone cancels a request after its handler has returned.
func TestReads_LeaveTheResponseOfAnEndedRequestAlone(t *testing.T) {
	t.Parallel()
	response := &deadlineCounter{}
	body := &limitedBody{controller: http.NewResponseController(response)}
	body.interrupt()
	require.Equal(t, 1, response.set)

	body.finish()
	body.interrupt()

	assert.Equal(t, 1, response.set)
}
