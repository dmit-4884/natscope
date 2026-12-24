// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package grpc

import (
	"bufio"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"testing"
	"testing/fstest"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// start serves a transport with a one-page frontend and returns its address.
func start(t *testing.T, loopback bool, user string, allowedHosts ...string) string {
	t.Helper()
	page := fstest.MapFS{"index.html": {Data: []byte("<!doctype html>")}}
	transport, err := New("127.0.0.1:0", page, slog.New(slog.DiscardHandler), loopback, allowedHosts)
	require.NoError(t, err)
	transport.RegisterHandlers(nil)
	if user != "" {
		transport.SetBasicAuth(user, "password")
	}
	require.NoError(t, transport.Listen(t.Context()))
	go func() { _ = transport.Serve() }()
	t.Cleanup(func() { _ = transport.GracefulStop(t.Context()) })
	return transport.listener.Addr().String()
}

func get(t *testing.T, address, host string) *http.Response {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+address+"/", http.NoBody)
	require.NoError(t, err)
	request.Host = host
	answer, err := http.DefaultClient.Do(request)
	require.NoError(t, err)
	require.NoError(t, answer.Body.Close())
	return answer
}

func TestTransport_ChecksHost(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name         string
		loopback     bool
		user         string
		allowedHosts []string
		want         int
	}{
		{name: "local", loopback: true, want: http.StatusMisdirectedRequest},
		{name: "local with a password", loopback: true, user: "admin", want: http.StatusMisdirectedRequest},
		{name: "on the network without a password", want: http.StatusMisdirectedRequest},
		{name: "on the network with a password", user: "admin", want: http.StatusUnauthorized},
		{name: "listed name", loopback: true, allowedHosts: []string{"natscope.example.com"}, want: http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			address := start(t, tt.loopback, tt.user, tt.allowedHosts...)
			assert.Equal(t, tt.want, get(t, address, "natscope.example.com").StatusCode)
		})
	}
}

func TestTransport_SetsSecurityHeaders(t *testing.T) {
	t.Parallel()
	address := start(t, true, "")

	for name, host := range map[string]string{"page": address, "refused request": "evil.example"} {
		header := get(t, address, host).Header
		assert.Equal(t, contentPolicy, header.Get("Content-Security-Policy"), name)
		assert.Equal(t, "DENY", header.Get("X-Frame-Options"), name)
		assert.Equal(t, "nosniff", header.Get("X-Content-Type-Options"), name)
		assert.Equal(t, "same-origin", header.Get("Referrer-Policy"), name)
	}
}

func TestTransport_MalformedAddress(t *testing.T) {
	t.Parallel()
	address := start(t, true, "")

	for _, path := range []string{"/c/1/streams/100%/messages", "/streams/%E0%A4%A/messages"} {
		conn, err := (&net.Dialer{}).DialContext(t.Context(), "tcp", address)
		require.NoError(t, err)
		_, err = fmt.Fprintf(conn, "GET %s HTTP/1.1\r\nHost: %s\r\n\r\n", path, address)
		require.NoError(t, err)

		answer, err := http.ReadResponse(bufio.NewReader(conn), nil)
		require.NoError(t, err)
		body, err := io.ReadAll(answer.Body)
		require.NoError(t, err)
		require.NoError(t, answer.Body.Close())
		require.NoError(t, conn.Close())

		assert.Equal(t, http.StatusBadRequest, answer.StatusCode, path)
		assert.Equal(t, "<!doctype html>", string(body), path)
		assert.Equal(t, "text/html; charset=utf-8", answer.Header.Get("Content-Type"), path)
		assert.Equal(t, contentPolicy, answer.Header.Get("Content-Security-Policy"), path)
	}
}
