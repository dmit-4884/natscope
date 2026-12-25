// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsurl

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/errs"
)

func TestSplitCredentials(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		urls      []string
		wantURLs  []string
		wantCreds *URLCredentials
	}{
		{
			name:     "NoUserinfo",
			urls:     []string{"nats://localhost:4222"},
			wantURLs: []string{"nats://localhost:4222"},
		},
		{
			name:      "UserPassword",
			urls:      []string{"nats://bob:s3cr3t@localhost:4222"},
			wantURLs:  []string{"nats://localhost:4222"},
			wantCreds: &URLCredentials{Username: "bob", Password: "s3cr3t"},
		},
		{
			name:      "BareTokenIsToken",
			urls:      []string{"nats://tok3n@localhost:4222"},
			wantURLs:  []string{"nats://localhost:4222"},
			wantCreds: &URLCredentials{Token: "tok3n"},
		},
		{
			name:      "EmptyPasswordStillUserPass",
			urls:      []string{"nats://bob:@localhost:4222"},
			wantURLs:  []string{"nats://localhost:4222"},
			wantCreds: &URLCredentials{Username: "bob"},
		},
		{
			name:     "EmptyUserinfoCarriesNothing",
			urls:     []string{"nats://@localhost:4222"},
			wantURLs: []string{"nats://localhost:4222"},
		},
		{
			name:      "PercentEncodedIsDecoded",
			urls:      []string{"nats://bob:p%40ss%3Aword@localhost:4222"},
			wantURLs:  []string{"nats://localhost:4222"},
			wantCreds: &URLCredentials{Username: "bob", Password: "p@ss:word"},
		},
		{
			name: "SameCredentialsAcrossURLs",
			urls: []string{
				"nats://bob:s3cr3t@h1:4222",
				"nats://bob:s3cr3t@h2:4222",
			},
			wantURLs:  []string{"nats://h1:4222", "nats://h2:4222"},
			wantCreds: &URLCredentials{Username: "bob", Password: "s3cr3t"},
		},
		{
			name: "CredentialsOnOnlyOneURL",
			urls: []string{
				"nats://h1:4222",
				"nats://bob:s3cr3t@h2:4222",
			},
			wantURLs:  []string{"nats://h1:4222", "nats://h2:4222"},
			wantCreds: &URLCredentials{Username: "bob", Password: "s3cr3t"},
		},
		{
			name:      "TLSScheme",
			urls:      []string{"tls://bob:s3cr3t@h1:4222"},
			wantURLs:  []string{"tls://h1:4222"},
			wantCreds: &URLCredentials{Username: "bob", Password: "s3cr3t"},
		},
		{
			name:      "WebsocketSchemeWithPath",
			urls:      []string{"wss://bob:s3cr3t@h1:443/nats"},
			wantURLs:  []string{"wss://h1:443/nats"},
			wantCreds: &URLCredentials{Username: "bob", Password: "s3cr3t"},
		},
		{
			name:     "WebsocketPathWithAt",
			urls:     []string{"wss://h1:443/a%40b?to=c%40d"},
			wantURLs: []string{"wss://h1:443/a%40b?to=c%40d"},
		},
		{
			name:      "ServersInOneEntry",
			urls:      []string{"nats://bob:s3cr3t@h1:4222, nats://bob:s3cr3t@h2:4222,", "h3"},
			wantURLs:  []string{"nats://h1:4222", "nats://h2:4222", "h3"},
			wantCreds: &URLCredentials{Username: "bob", Password: "s3cr3t"},
		},
		{
			name:     "Empty",
			urls:     nil,
			wantURLs: nil,
		},
		{
			name:      "SchemeLessUserPassword",
			urls:      []string{"bob:s3cr3t@localhost:4222"},
			wantURLs:  []string{"localhost:4222"},
			wantCreds: &URLCredentials{Username: "bob", Password: "s3cr3t"},
		},
		{
			name:      "SchemeLessBareToken",
			urls:      []string{"tok3n@localhost:4222"},
			wantURLs:  []string{"localhost:4222"},
			wantCreds: &URLCredentials{Token: "tok3n"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			gotURLs, gotCreds, err := SplitCredentials(tt.urls)

			require.NoError(t, err)
			assert.Equal(t, tt.wantURLs, gotURLs)
			assert.Equal(t, tt.wantCreds, gotCreds)
		})
	}
}

func TestSplitCredentialsMixed(t *testing.T) {
	t.Parallel()

	_, _, err := SplitCredentials([]string{
		"nats://bob:s3cr3t@h1:4222",
		"nats://eve:hunter2@h2:4222",
	})

	require.ErrorIs(t, err, errs.ErrConnectionURLCredentialsMixed)
}

// TestSplitCredentialsUnparseableWithUserinfoIsRejected checks that a URL whose credentials cannot be told apart is
// rejected without showing them.
func TestSplitCredentialsUnparseableWithUserinfoIsRejected(t *testing.T) {
	t.Parallel()

	const secret = "s3cr3t"
	for _, raw := range []string{
		"nats://bob:" + secret + "-%zz@h1:4222",
		"nats://bob:" + secret + "/x@h1:4222",
		"nats://bob:" + secret + "?x@h1:4222",
		"nats://bob:" + secret + "#x@h1:4222",
		"bob:x/" + secret + "@h1:4222",
		// These parse, with the beginning of the password as the port and of the token as the host.
		"nats://bob:123/" + secret + "@h1:4222",
		"tls://bob:123?" + secret + "@h1:4222",
		"nats://token/" + secret + "@h1:4222",
		"wss://bob:12/" + secret + "@h1/nats",
		"ws://bob:12#" + secret + "@h1",
		"ws://bob:12?" + secret + "@h1",
		"wss://" + secret + "/x@h1/nats",
		"wss://bob:x@y/" + secret + "@h1/nats",
		"token#" + secret + "@h1:4222",
	} {
		_, _, err := SplitCredentials([]string{raw})

		require.ErrorIs(t, err, errs.ErrConnectionURLInvalid, raw)
		assert.NotContains(t, err.Error(), secret)
		assert.NotContains(t, StripCredentials([]string{raw})[0], secret)
	}
}

// TestSplitCredentials_ACommaInThePassword checks both halves of an address that its password cuts into two servers.
func TestSplitCredentials_ACommaInThePassword(t *testing.T) {
	t.Parallel()
	for _, raw := range []string{"nats://bob:s3cr3t,x@h1:4222", "bob:s3cr3t,x@h1:4222", "tls://h0:4222,nats://bob:1s3cr3t,x@h1", "wss://bob:s3cr3t,x@h1/nats"} {
		_, _, err := SplitCredentials([]string{raw})

		require.ErrorIs(t, err, errs.ErrConnectionURLInvalid, raw)
		assert.NotContains(t, err.Error(), "s3cr3t")
		assert.Contains(t, err.Error(), "%2C")
	}
	for _, raw := range []string{"nats://[::1]:4222", "[fe80::1]:4222", "h", "h:4222", "wss://h:443/a:b", "nats://bob:s3cr3t%2Cx@h1:4222"} {
		_, _, err := SplitCredentials([]string{raw})
		require.NoError(t, err, raw)
	}
}

func TestStripCredentialsMasksWhatItCannotParse(t *testing.T) {
	t.Parallel()

	const secret = "s3cr3t-%zz"
	got := StripCredentials([]string{"nats://bob:" + secret + "@h1:4222"})

	require.Len(t, got, 1)
	assert.NotContains(t, got[0], secret)
}

func TestSplitCredentialsDoesNotAliasInput(t *testing.T) {
	t.Parallel()

	in := []string{"nats://bob:s3cr3t@h1:4222"}
	out, _, err := SplitCredentials(in)

	require.NoError(t, err)
	assert.Equal(t, []string{"nats://bob:s3cr3t@h1:4222"}, in, "input must not be mutated")
	assert.Equal(t, []string{"nats://h1:4222"}, out)
}

func TestStripCredentials(t *testing.T) {
	t.Parallel()

	got := StripCredentials([]string{
		"nats://bob:s3cr3t@h1:4222",
		"nats://h2:4222",
		"nats://tok3n@h3:4222,nats://bob:s3cr3t@h4:4222",
	})

	assert.Equal(t, []string{"nats://h1:4222", "nats://h2:4222", "nats://h3:4222", "nats://h4:4222"}, got)
}

func TestStripCredentialsNeverFailsOnMixed(t *testing.T) {
	t.Parallel()

	got := StripCredentials([]string{
		"nats://bob:s3cr3t@h1:4222",
		"nats://eve:hunter2@h2:4222",
	})

	assert.Equal(t, []string{"nats://h1:4222", "nats://h2:4222"}, got)
}

func TestMaskURL(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		raw  string
		want string
	}{
		{name: "NoUserinfo", raw: "nats://localhost:4222", want: "nats://localhost:4222"},
		{name: "UserPassword", raw: "nats://bob:s3cr3t@h1:4222", want: "nats://***@h1:4222"},
		{name: "BareToken", raw: "nats://tok3n@h1:4222", want: "nats://***@h1:4222"},
		{name: "WithPath", raw: "wss://bob:s3cr3t@h1:443/nats", want: "wss://***@h1:443/nats"},
		{name: "SchemeLess", raw: "bob:s3cr3t@h1:4222", want: "***@h1:4222"},
		{name: "ServersInOneEntry", raw: "nats://bob:s3cr3t@h1,h2,tok3n@h3", want: "nats://***@h1,h2,***@h3"},
		{name: "AtInPathMayEndAPassword", raw: "wss://h1:443/a@b", want: "wss://***@b"},
		{name: "SlashInAPasswordOfAWebSocket", raw: "wss://bob:12/s3cr3t@h1/nats", want: "wss://***@h1/nats"},
		{name: "SlashInPassword", raw: "nats://bob:s3/cr3t@h1:4222", want: "nats://***@h1:4222"},
		{name: "InsideAnErrorText", raw: `dial "tls://bob:s3?cr3t@h1:4222": refused`, want: `dial "tls://***@h1:4222": refused`},
		{name: "AtInTokenKeepsHostIntact", raw: "nats://to@ken@h1:4222", want: "nats://***@h1:4222"},
		{name: "SchemeBehindTheUserinfo", raw: "bob:s3cr3t@h1?next=nats://h2", want: "***@h1?next=nats://h2"},
		{name: "Empty", raw: "", want: ""},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, MaskURL(tt.raw))
		})
	}
}

// TestMaskURLFailsClosed pins the property that actually matters: whatever the
// input shape, no secret survives masking.
func TestMaskURLFailsClosed(t *testing.T) {
	t.Parallel()

	const secret = "s3cr3t"
	raws := []string{
		"nats://bob:" + secret + "@h1:4222",
		"nats://" + secret + "@h1:4222",
		"nats://bob:" + secret + "@h1:4222/path?x=1",
		"nats://bob:" + secret + "@@h1:4222",
		"nats://bob:" + secret + "@h1:4222|garbage",
		"nats://bob:" + secret + "@h\x7fost:4222",
		"://bob:" + secret + "@h1:4222",
		"bob:" + secret + "@h1:4222",
		"nats://bob:" + secret + "/x@h1:4222",
		"nats://bob:x/" + secret + "@h1:4222",
		"nats://bob:x?" + secret + "@h1:4222",
		"nats://bob:x#" + secret + "@h1:4222",
		"nats://bob:x@" + secret + "@h1:4222",
		"nats://" + secret + "/x@h1:4222",
		"bob:x/" + secret + "@h1:4222",
		"bob:" + secret + "://x@h1:4222",
	}

	for _, raw := range raws {
		t.Run(raw, func(t *testing.T) {
			t.Parallel()
			assert.NotContains(t, MaskURL(raw), secret)
		})
	}
}

func TestMaskURLs(t *testing.T) {
	t.Parallel()

	got := MaskURLs([]string{"nats://bob:s3cr3t@h1:4222", "nats://h2:4222"})

	assert.Equal(t, "nats://***@h1:4222,nats://h2:4222", got)
	assert.False(t, strings.Contains(got, "s3cr3t"))
}
