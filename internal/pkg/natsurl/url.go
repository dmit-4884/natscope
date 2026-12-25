// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package natsurl takes the credentials out of server URLs, or hides them in what goes to a log.
package natsurl

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"

	"github.com/dmit-4884/natscope/internal/errs"

	corestrings "github.com/altessa-s/go-atlas-core/text/strings"
)

const maskedUserinfo = "***"

// URLCredentials are the credentials carried in a NATS server URL's userinfo.
// Follows nats.go: "user:pass@" is user/password, a bare "token@" is a token.
type URLCredentials struct {
	Username string
	Password string
	Token    string
}

// SplitCredentials removes the userinfo from every URL and returns the cleaned
// URLs plus the single credential set they carried, or nil when none did. An
// entry may list several servers separated by commas, as nats.go accepts; each
// becomes a URL of its own. URLs embedding different credentials yield
// [errs.ErrConnectionURLCredentialsMixed]. A URL with "@" that fails to parse
// or holds one behind the host, and one whose port is no number, yield [errs.ErrConnectionURLInvalid].
func SplitCredentials(urls []string) ([]string, *URLCredentials, error) {
	if len(urls) == 0 {
		return urls, nil, nil
	}

	var out []string
	var found *URLCredentials
	for _, raw := range splitServers(urls) {
		cleaned, creds, err := splitOne(raw)
		if err != nil {
			return nil, nil, err
		}
		out = append(out, cleaned)
		if creds == nil {
			continue
		}
		if found != nil && *found != *creds {
			return nil, nil, errs.ErrConnectionURLCredentialsMixed
		}
		found = creds
	}
	return out, found, nil
}

// StripCredentials returns the URLs with any embedded userinfo removed. Unlike
// [SplitCredentials] it never fails: a URL it cannot confidently parse comes
// back masked.
func StripCredentials(urls []string) []string {
	if len(urls) == 0 {
		return urls
	}
	var out []string
	for _, raw := range splitServers(urls) {
		cleaned, _, err := splitOne(raw)
		if err != nil {
			cleaned = MaskURL(raw)
		}
		out = append(out, cleaned)
	}
	return out
}

// splitServers gives every server of a comma-separated entry an entry of its own.
func splitServers(urls []string) []string {
	out := make([]string, 0, len(urls))
	for _, entry := range urls {
		out = append(out, corestrings.Split(entry, corestrings.SplitOptions{Separator: ",", TrimSpace: true, SkipEmpty: true})...)
	}
	return out
}

// MaskURL replaces a URL's userinfo with "***" so it is safe to log, in every
// part of a comma-separated list. Operates on the raw string so input net/url
// rejects is masked too: this must fail closed.
func MaskURL(raw string) string {
	if !strings.Contains(raw, "@") {
		return raw
	}
	servers := strings.Split(raw, ",")
	for i, server := range servers {
		start := 0
		if scheme := natsScheme.FindStringIndex(server[:max(strings.LastIndexByte(server, '@'), 0)]); scheme != nil {
			start = scheme[1]
		}
		servers[i] = maskUserinfo(server, start)
	}
	return strings.Join(servers, ",")
}

// MaskURLs masks every URL and joins them comma-separated for use as one log field.
func MaskURLs(urls []string) string {
	if len(urls) == 0 {
		return ""
	}
	masked := make([]string, len(urls))
	for i, raw := range urls {
		masked[i] = MaskURL(raw)
	}
	return strings.Join(masked, ",")
}

// splitOne strips the userinfo from one URL, adding a missing "nats://" scheme first as nats.go does.
// A URL with "@" that still fails to parse, or whose password a delimiter has cut, returns [errs.ErrConnectionURLInvalid].
func splitOne(raw string) (string, *URLCredentials, error) {
	if !strings.Contains(raw, "@") {
		// The comma of a password makes two servers of one, and the first ends in the beginning of the password.
		if m := wordAsPort.FindStringSubmatch(raw); m != nil {
			return "", nil, invalidURL(m[1] + maskedUserinfo)
		}
		return raw, nil, nil
	}

	target := raw
	hasScheme := strings.Contains(raw, "://")
	if !hasScheme {
		target = "nats://" + raw
	}

	u, err := url.Parse(target)
	if err != nil || HasStrayAt(u) {
		return "", nil, invalidURL(MaskURL(raw))
	}
	if u.User == nil {
		return raw, nil, nil
	}

	username := u.User.Username()
	password, hasPassword := u.User.Password()
	u.User = nil
	cleaned := u.String()
	if !hasScheme {
		cleaned = strings.TrimPrefix(cleaned, "nats://")
	}

	switch {
	case hasPassword:
		return cleaned, &URLCredentials{Username: username, Password: password}, nil
	case username != "":
		return cleaned, &URLCredentials{Token: username}, nil
	default:
		return cleaned, nil, nil
	}
}

// wordAsPort matches an address whose port is no number, up to the port.
var wordAsPort = regexp.MustCompile(`^((?:[a-zA-Z]+://)?[^:/?#\[\]]+:)[^/?#]*[^0-9/?#]`)

func invalidURL(masked string) error {
	return fmt.Errorf("%w: %q (write , / ? # and @ in a password as %%2C %%2F %%3F %%23 and %%40, and @ in a path as %%40)",
		errs.ErrConnectionURLInvalid, masked)
}

// HasStrayAt reports an "@" behind the host that is not written as %40. A "/", "?" or "#" in a password cuts it in two, and
// what u takes for the host and the port is then the user name and the beginning of the password.
func HasStrayAt(u *url.URL) bool {
	return strings.Contains(u.EscapedPath()+u.RawQuery+u.EscapedFragment(), "@")
}

var natsScheme = regexp.MustCompile(`(?i)(?:nats|tls|wss?)://`)

// MaskText hides the credentials of the URLs in a text, such as the one of an error, from the first scheme on.
func MaskText(s string) string {
	const sep = "://"
	scheme := strings.Index(s, sep)
	if scheme == -1 {
		return s
	}
	return maskUserinfo(s, scheme+len(sep))
}

// maskUserinfo hides everything from start, where the userinfo of a URL begins, to the last "@": a password can hold any
// character, "/", "?" and "#" included, which end the authority of a URL. A path with an "@" costs the host that way.
func maskUserinfo(s string, start int) string {
	at := strings.LastIndexByte(s, '@')
	if at < start {
		return s
	}
	return s[:start] + maskedUserinfo + s[at:]
}
