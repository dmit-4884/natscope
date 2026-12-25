// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package grpc

import (
	"log/slog"
	"net/http"
	"net/url"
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
		{name: "local with a password, as behind a proxy", loopback: true, user: "admin", want: http.StatusUnauthorized},
		{name: "on the network without a password", want: http.StatusMisdirectedRequest},
		{name: "on the network with a password", user: "admin", want: http.StatusUnauthorized},
		{name: "name missing from the list", loopback: true, user: "admin", allowedHosts: []string{"other.example"}, want: http.StatusMisdirectedRequest},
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

func TestTransport_ChecksCredentials(t *testing.T) {
	t.Parallel()
	address := start(t, true, "admin")

	tests := []struct {
		name  string
		login *url.Userinfo
		want  int
	}{
		{name: "right name and password", login: url.UserPassword("admin", "password"), want: http.StatusOK},
		{name: "wrong password", login: url.UserPassword("admin", "guess"), want: http.StatusUnauthorized},
		{name: "wrong name", login: url.UserPassword("guest", "password"), want: http.StatusUnauthorized},
		{name: "empty password", login: url.UserPassword("admin", ""), want: http.StatusUnauthorized},
		{name: "no credentials", want: http.StatusUnauthorized},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+address+"/", http.NoBody)
			require.NoError(t, err)
			request.URL.User = tt.login

			answer, err := http.DefaultClient.Do(request)
			require.NoError(t, err)
			require.NoError(t, answer.Body.Close())

			assert.Equal(t, tt.want, answer.StatusCode)
			assert.Equal(t, tt.want == http.StatusUnauthorized, answer.Header.Get("WWW-Authenticate") != "", "asks the browser to log in")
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
