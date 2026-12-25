// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"cmp"
	"net/url"
	"strings"
)

// natsScheme is what the scheme of a server URL says about the connection.
type natsScheme struct {
	port        string // the one nats.go dials for an address without any
	isWebSocket bool
	isEncrypted bool
}

var natsSchemes = map[string]natsScheme{
	"nats": {port: "4222"},
	"tls":  {port: "4222", isEncrypted: true},
	"ws":   {port: "80", isWebSocket: true},
	"wss":  {port: "443", isWebSocket: true, isEncrypted: true},
}

// serverAddress is what a server URL leads to, whichever way it is written.
type serverAddress struct {
	host, port  string
	path, query string // a proxy in front of a WebSocket can send each of them to another server
	isWebSocket bool
	isEncrypted bool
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
	scheme := natsSchemes[u.Scheme]
	return serverAddress{
		host:        strings.ToLower(u.Hostname()),
		port:        cmp.Or(u.Port(), scheme.port),
		path:        strings.TrimSuffix(u.EscapedPath(), "/"),
		query:       u.RawQuery,
		isWebSocket: scheme.isWebSocket,
		isEncrypted: scheme.isEncrypted,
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
