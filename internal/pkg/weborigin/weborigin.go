// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package weborigin tells web servers apart and keeps credentials on the one they are for.
package weborigin

import (
	"net"
	"net/http"
	"net/url"
	"strings"

	"github.com/dmit-4884/natscope/internal/errs"
)

var defaultPorts = map[string]string{"http": "80", "https": "443"}

// maxRedirects is how many redirects net/http follows by default.
const maxRedirects = 10

// Of is the scheme, host and port of u.
func Of(u *url.URL) string {
	port := u.Port()
	if port == "" {
		port = defaultPorts[u.Scheme]
	}
	return u.Scheme + "://" + net.JoinHostPort(strings.ToLower(u.Hostname()), port)
}

// CheckRedirect is for http.Client. It follows a request with credentials on its own server only: net/http itself compares
// the host names, and sends the credentials to another port or from https to http too.
func CheckRedirect(req *http.Request, via []*http.Request) error {
	first := via[0]
	switch {
	case len(via) >= maxRedirects:
		return errs.InvalidRequest("%s redirects more than %d times", Of(first.URL), maxRedirects)
	case first.Header.Get("Authorization") == "" || Of(first.URL) == Of(req.URL):
		return nil
	default:
		return errs.InvalidRequest("%s sends on to another server, %s, which the token is not for: enter that address in the settings of the source",
			Of(first.URL), Of(req.URL))
	}
}
