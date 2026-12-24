// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package weborigin

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOf(t *testing.T) {
	t.Parallel()
	for address, want := range map[string]string{
		"https://Host.example/a/b": "https://host.example:443",
		"http://host.example":      "http://host.example:80",
		"http://[::1]:8080/x":      "http://[::1]:8080",
	} {
		u, err := url.Parse(address)
		require.NoError(t, err)
		assert.Equal(t, want, Of(u), address)
	}
}

func TestCheckRedirect(t *testing.T) {
	t.Parallel()
	var seen []string
	other := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		seen = append(seen, r.Header.Get("Authorization"))
	}))
	t.Cleanup(other.Close)
	mux := http.NewServeMux()
	mux.Handle("/away", http.RedirectHandler(other.URL, http.StatusFound))
	mux.Handle("/near", http.RedirectHandler("/here", http.StatusFound))
	mux.HandleFunc("/here", func(http.ResponseWriter, *http.Request) {})
	mux.Handle("/around", http.RedirectHandler("/around", http.StatusFound))
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	client := &http.Client{CheckRedirect: CheckRedirect}
	get := func(path, token string) error {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, server.URL+path, nil)
		require.NoError(t, err)
		if token != "" {
			req.Header.Set("Authorization", token)
		}
		resp, err := client.Do(req)
		if err == nil {
			_ = resp.Body.Close()
		}
		return err
	}

	require.ErrorContains(t, get("/away", "Bearer x"), "enter that address in the settings of the source")
	assert.Empty(t, seen, "the token stayed at home")
	require.NoError(t, get("/away", ""))
	assert.Equal(t, []string{""}, seen)
	require.NoError(t, get("/near", "Bearer x"))
	require.ErrorContains(t, get("/around", ""), "redirects more than 10 times")
}
