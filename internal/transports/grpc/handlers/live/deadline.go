// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"net/http"
	"time"
)

// writeTimeout bounds one write to a client that stopped reading.
const writeTimeout = 10 * time.Second

// limitWrites ends the response of next when a write to the client takes longer than limit. The server then cancels
// the request's context, which ends the stream behind the response.
func limitWrites(next http.Handler, limit time.Duration) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(&limitedWriter{ResponseWriter: w, limit: limit}, r)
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

// start sets the deadline of a write; the returned func clears it.
func (w *limitedWriter) start() (stop func()) {
	controller := http.NewResponseController(w.ResponseWriter)
	_ = controller.SetWriteDeadline(time.Now().Add(w.limit)) //nolint:errcheck // the listener's connections support deadlines
	return func() {
		_ = controller.SetWriteDeadline(time.Time{}) //nolint:errcheck // same
	}
}
