// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package hostcheck refuses requests that reach a server under a name it does not know. A web page can point its own
// name at 127.0.0.1 (DNS rebinding), and the browser would then let it talk to a local server as its own origin.
package hostcheck

import (
	"log/slog"
	"net"
	"net/http"
	"strings"
)

// New returns a middleware that lets through localhost, IP addresses and allowedHosts, whose ports and case do not
// matter. With anyName every name passes, unless there are allowedHosts.
func New(allowedHosts []string, anyName bool, logger *slog.Logger) func(http.Handler) http.Handler {
	known := make(map[string]struct{}, len(allowedHosts))
	for _, host := range allowedHosts {
		if name := hostName(host); name != "" {
			known[name] = struct{}{}
		}
	}
	allowed := func(host string) bool {
		name := hostName(host)
		if name == "localhost" || net.ParseIP(name) != nil {
			return true
		}
		_, ok := known[name]
		return ok || anyName && len(known) == 0
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !allowed(r.Host) {
				logger.WarnContext(r.Context(), "rejected request with untrusted Host header",
					slog.String("host", r.Host),
					slog.String("remote", r.RemoteAddr),
					slog.String("path", r.URL.Path))
				http.Error(w, "invalid host", http.StatusMisdirectedRequest)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// hostName strips the port and IPv6 brackets from a Host value and lowercases it.
func hostName(host string) string {
	host = strings.TrimSpace(host)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	return strings.ToLower(strings.TrimSuffix(strings.TrimPrefix(host, "["), "]"))
}
