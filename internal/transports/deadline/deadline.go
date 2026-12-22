// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package deadline bounds how long an HTTP handler waits for a client that has stopped reading or sending. The server
// itself has no such limit, because its streams live long.
package deadline

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"sync"
	"time"
)

// ErrClientStalled is what a request body limited by Reads returns once its client has stopped sending.
var ErrClientStalled = errors.New("the client stopped sending its request")

// Writes ends the response of next when a write to the client takes longer than limit. The server then cancels
// the request's context, which ends the stream behind the response.
func Writes(next http.Handler, limit time.Duration) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(&limitedWriter{ResponseWriter: w, limit: limit}, r)
	})
}

// Reads fails a read of the request body in next with ErrClientStalled when nothing comes from the client for limit, and
// ends it with the context of the request.
func Reads(next http.Handler, limit time.Duration) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body := &limitedBody{ReadCloser: r.Body, ctx: r.Context(), controller: http.NewResponseController(w), limit: limit}
		defer body.finish()
		defer context.AfterFunc(r.Context(), body.interrupt)()
		r = r.WithContext(r.Context())
		r.Body = body
		next.ServeHTTP(w, r)
	})
}

// limitedWriter gives every write and flush its own deadline. The deadline is off in between, because HTTP/2 ends the
// response of a stream whose deadline passes even when nothing is being written.
type limitedWriter struct {
	http.ResponseWriter
	limit time.Duration
}

func (w *limitedWriter) Write(p []byte) (int, error) {
	defer w.start()()
	return w.ResponseWriter.Write(p)
}

// Flush implements [http.Flusher].
func (w *limitedWriter) Flush() {
	defer w.start()()
	_ = http.NewResponseController(w.ResponseWriter).Flush() //nolint:errcheck // the next write reports a broken connection
}

// Unwrap lets [http.ResponseController] reach the response.
func (w *limitedWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// start sets the deadline of a write; the returned func clears it.
func (w *limitedWriter) start() (stop func()) {
	controller := http.NewResponseController(w.ResponseWriter)
	_ = controller.SetWriteDeadline(time.Now().Add(w.limit)) //nolint:errcheck // the listener's connections support deadlines
	return func() {
		_ = controller.SetWriteDeadline(time.Time{}) //nolint:errcheck // same
	}
}

// limitedBody gives every read its own deadline, which is off in between like that of limitedWriter. A deadline that
// has passed stays, so that the server does not wait for the rest of the body either.
type limitedBody struct {
	io.ReadCloser
	ctx        context.Context //nolint:containedctx // io.Reader takes no context
	controller *http.ResponseController
	limit      time.Duration

	mu       sync.Mutex
	finished bool
}

func (b *limitedBody) Read(p []byte) (int, error) {
	deadline := time.Now().Add(b.limit)
	_ = b.controller.SetReadDeadline(deadline) //nolint:errcheck // the listener's connections support deadlines
	if err := b.ctx.Err(); err != nil {
		b.interrupt()
		return 0, err
	}
	n, err := b.ReadCloser.Read(p)
	if errors.Is(err, os.ErrDeadlineExceeded) {
		if time.Now().Before(deadline) {
			return n, b.ctx.Err() // interrupted
		}
		return n, ErrClientStalled
	}
	_ = b.controller.SetReadDeadline(time.Time{}) //nolint:errcheck // same
	return n, err
}

// interrupt ends a read under way. It may still be running when the handler returns, and the response is not to be used
// after that.
func (b *limitedBody) interrupt() {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.finished {
		return
	}
	_ = b.controller.SetReadDeadline(time.Unix(1, 0)) //nolint:errcheck // same
}

func (b *limitedBody) finish() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.finished = true
}
