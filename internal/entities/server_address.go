// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"cmp"
	"net/url"
	"strings"
)

// natsPorts are the ports nats.go dials for an address without one.
var natsPorts = map[string]string{"nats": "4222", "tls": "4222", "ws": "80", "wss": "443"}

// serverAddress is what a server URL leads to, whichever way it is written.
type serverAddress struct {
	host, port, path string
	isWebSocket      bool
	isEncrypted      bool
}

// parseServerAddress reads a server URL the way nats.go does: one without a scheme is nats://. The web form follows the
// same rules in serverAddress.ts.
func parseServerAddress(raw string) (address serverAddress, ok bool) {
	if !strings.Contains(raw, "://") {
		raw = "nats://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" {
		return serverAddress{}, false
	}
	return serverAddress{
		host:        strings.ToLower(u.Hostname()),
		port:        cmp.Or(u.Port(), natsPorts[u.Scheme]),
		path:        strings.TrimSuffix(u.EscapedPath(), "/"),
		isWebSocket: u.Scheme == "ws" || u.Scheme == "wss",
		isEncrypted: u.Scheme == "tls" || u.Scheme == "wss",
	}, true
}

// leadsTo reports whether raw is another way to write known, or its encrypted form. An address that gives up the
// encryption of known is not: a secret would travel in the open.
func leadsTo(raw, known string) bool {
	if raw == known {
		return true
	}
	a, okA := parseServerAddress(raw)
	b, okB := parseServerAddress(known)
	if !okA || !okB || b.isEncrypted && !a.isEncrypted {
		return false
	}
	a.isEncrypted = b.isEncrypted
	return a == b
}
