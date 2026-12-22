// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package hostcheck_test

import (
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/dmit-4884/natscope/internal/transports/hostcheck"
)

func TestNew(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name         string
		anyName      bool
		allowedHosts []string
		host         string
		want         int
	}{
		{name: "localhost on the bound port", host: "localhost:4280", want: http.StatusOK},
		{name: "localhost through a tunnel", host: "localhost:9000", want: http.StatusOK},
		{name: "IPv4 address", host: "127.0.0.1:4280", want: http.StatusOK},
		{name: "IPv6 address", host: "[::1]:4280", want: http.StatusOK},
		{name: "unknown name", host: "evil.example:4280", want: http.StatusMisdirectedRequest},
		{name: "name missing from the list", allowedHosts: []string{"other.example"}, host: "evil.example", want: http.StatusMisdirectedRequest},
		{name: "listed name", allowedHosts: []string{"Natscope.Example.com:443"}, host: "natscope.example.com", want: http.StatusOK},
		{name: "any name", anyName: true, host: "natscope.example.com", want: http.StatusOK},
		{name: "a list narrows any name", anyName: true, allowedHosts: []string{"natscope.example.com"}, host: "evil.example", want: http.StatusMisdirectedRequest},
		{name: "blank entries are no list", anyName: true, allowedHosts: []string{" "}, host: "natscope.example.com", want: http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			served := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
			handler := hostcheck.New(tt.allowedHosts, tt.anyName, slog.New(slog.DiscardHandler))(served)

			request := httptest.NewRequestWithContext(t.Context(), http.MethodGet, "/", http.NoBody)
			request.Host = tt.host
			answer := httptest.NewRecorder()
			handler.ServeHTTP(answer, request)
			assert.Equal(t, tt.want, answer.Code)
		})
	}
}
