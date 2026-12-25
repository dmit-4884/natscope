// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/errs"
)

func TestSavedConnectionNew(t *testing.T) {
	t.Parallel()

	t.Run("WithoutInit", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew()
		require.NotNil(t, c)
		assert.NotEmpty(t, c.Id, "Id should be set")
		assert.Positive(t, c.CreatedAt, "CreatedAt should be positive")
		assert.Empty(t, c.Name, "Name should be empty")
		assert.Nil(t, c.URLs, "URLs should be nil")
		assert.Nil(t, c.Auth, "Auth should be nil")
		assert.Nil(t, c.TLS, "TLS should be nil")
		assert.Nil(t, c.Connection, "Connection should be nil")
		assert.Nil(t, c.Reconnect, "Reconnect should be nil")
		assert.Nil(t, c.Ping, "Ping should be nil")
	})

	t.Run("WithInit", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew(func(c *SavedConnection) {
			c.Name = "test"
			c.URLs = []string{"nats://localhost:4222"}
		})
		assert.Equal(t, "test", c.Name)
		assert.Equal(t, []string{"nats://localhost:4222"}, c.URLs)
	})

	t.Run("WithNilInit", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew(nil)
		require.NotNil(t, c)
		assert.NotEmpty(t, c.Id)
	})
}

func TestSavedConnection_ApplyUpdate(t *testing.T) {
	t.Parallel()

	t.Run("UpdatesFields", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew(func(c *SavedConnection) {
			c.Name = "old-name"
			c.URLs = []string{"nats://old:4222"}
		})
		// Seed a known-old UpdatedAt instead of sleeping (deterministic, race-free).
		c.UpdatedAt = time.UnixMilli(1).UTC()
		require.NoError(t, c.ApplyUpdate(&SavedConnectionUpdate{
			Name: new("new-name"),
			URLs: []string{"nats://new:4222"},
		}))

		assert.Equal(t, "new-name", c.Name)
		assert.Equal(t, []string{"nats://new:4222"}, c.URLs)
		assert.True(t, c.UpdatedAt.After(time.UnixMilli(1).UTC()), "UpdatedAt should advance")
	})

	t.Run("PartialUpdate_NilFieldsIgnored", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew(func(c *SavedConnection) {
			c.Name = "keep-this"
			c.URLs = []string{"nats://keep:4222"}
		})

		require.NoError(t, c.ApplyUpdate(&SavedConnectionUpdate{
			Name: new("changed"),
			// URLs is nil — should not change
		}))

		assert.Equal(t, "changed", c.Name)
		assert.Equal(t, []string{"nats://keep:4222"}, c.URLs, "URLs should not change when nil in update")
	})

	t.Run("NilReceiver", func(t *testing.T) {
		t.Parallel()
		var c *SavedConnection
		require.NoError(t, c.ApplyUpdate(&SavedConnectionUpdate{Name: new("x")}))
	})

	t.Run("NilRequest", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew()
		oldUpdatedAt := c.UpdatedAt
		require.NoError(t, c.ApplyUpdate(nil))
		assert.Equal(t, oldUpdatedAt, c.UpdatedAt, "UpdatedAt should not change when request is nil")
	})

	t.Run("UpdateAuthConfig", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew()

		require.NoError(t, c.ApplyUpdate(&SavedConnectionUpdate{
			Auth: &AuthConfig{
				Method:   AuthMethodUserPass,
				Username: new("admin"),
				Password: new("secret"),
			},
		}))

		require.NotNil(t, c.Auth)
		assert.Equal(t, AuthMethodUserPass, c.Auth.Method)
		require.NotNil(t, c.Auth.Username)
		assert.Equal(t, "admin", *c.Auth.Username)
		require.NotNil(t, c.Auth.Password)
		assert.Equal(t, "secret", *c.Auth.Password)
	})

	t.Run("UpdateTLSConfig", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew()

		require.NoError(t, c.ApplyUpdate(&SavedConnectionUpdate{
			TLS: &TlsConfig{
				SkipVerify: true,
				TlsFirst:   true,
			},
		}))

		require.NotNil(t, c.TLS)
		assert.True(t, c.TLS.SkipVerify)
		assert.True(t, c.TLS.TlsFirst)
	})
}

// TestSavedConnection_ApplyUpdate_Secrets checks what an edit does to stored secrets: a client never receives them, so it
// sends a group of settings without the ones it did not change.
func TestSavedConnection_ApplyUpdate_Secrets(t *testing.T) {
	t.Parallel()
	userPass := func(username, password *string) *AuthConfig {
		return &AuthConfig{Method: AuthMethodUserPass, Username: username, Password: password}
	}

	auth := map[string]struct{ stored, update, want *AuthConfig }{
		"a password left out stays": {
			stored: userPass(new("bob"), new("old")), update: userPass(new("alice"), nil), want: userPass(new("alice"), new("old")),
		},
		"a new password wins": {
			stored: userPass(new("bob"), new("old")), update: userPass(new("bob"), new("new")), want: userPass(new("bob"), new("new")),
		},
		"every kind of secret stays": {
			stored: &AuthConfig{Method: AuthMethodCredentials, Token: new("t"), NkeySeed: new("n"), Credentials: new("c"), JWT: new("j")},
			update: &AuthConfig{Method: AuthMethodCredentials},
			want:   &AuthConfig{Method: AuthMethodCredentials, Token: new("t"), NkeySeed: new("n"), Credentials: new("c"), JWT: new("j")},
		},
		"a JWT and seed replace a .creds file": {
			stored: &AuthConfig{Method: AuthMethodCredentials, Credentials: new("c")},
			update: &AuthConfig{Method: AuthMethodCredentials, JWT: new("j"), NkeySeed: new("n")},
			want:   &AuthConfig{Method: AuthMethodCredentials, JWT: new("j"), NkeySeed: new("n")},
		},
		"a .creds file replaces a JWT and seed": {
			stored: &AuthConfig{Method: AuthMethodCredentials, JWT: new("j"), NkeySeed: new("n")},
			update: &AuthConfig{Method: AuthMethodCredentials, Credentials: new("c")},
			want:   &AuthConfig{Method: AuthMethodCredentials, Credentials: new("c")},
		},
		"a new JWT keeps the seed": {
			stored: &AuthConfig{Method: AuthMethodCredentials, JWT: new("j"), NkeySeed: new("n")},
			update: &AuthConfig{Method: AuthMethodCredentials, JWT: new("j2")},
			want:   &AuthConfig{Method: AuthMethodCredentials, JWT: new("j2"), NkeySeed: new("n")},
		},
		"another method drops the secrets of the old one": {
			stored: userPass(new("bob"), new("old")),
			update: &AuthConfig{Method: AuthMethodToken, Token: new("t")},
			want:   &AuthConfig{Method: AuthMethodToken, Token: new("t")},
		},
		"no authentication drops them": {stored: userPass(new("bob"), new("old")), update: &AuthConfig{Method: AuthMethodNone}},
		"an empty group drops them":    {stored: userPass(new("bob"), new("old")), update: &AuthConfig{}},
		"no group changes nothing":     {stored: userPass(new("bob"), new("old")), want: userPass(new("bob"), new("old"))},
	}
	for name, tt := range auth {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := SavedConnectionNew(func(c *SavedConnection) { c.Auth = tt.stored })
			require.NoError(t, c.ApplyUpdate(&SavedConnectionUpdate{Auth: tt.update}))
			assert.Equal(t, tt.want, c.Auth)
		})
	}

	tls := map[string]struct{ stored, update, want *TlsConfig }{
		"a client key left out stays": {
			stored: &TlsConfig{ClientCert: new("cert"), ClientKey: new("key")},
			update: &TlsConfig{ClientCert: new("cert"), TlsFirst: true},
			want:   &TlsConfig{ClientCert: new("cert"), ClientKey: new("key"), TlsFirst: true},
		},
		"without its certificate it goes": {
			stored: &TlsConfig{ClientCert: new("cert"), ClientKey: new("key")},
			update: &TlsConfig{CaCert: new("ca")},
			want:   &TlsConfig{CaCert: new("ca")},
		},
		"an empty group removes TLS": {stored: &TlsConfig{ClientCert: new("cert"), ClientKey: new("key")}, update: &TlsConfig{}},
	}
	for name, tt := range tls {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := SavedConnectionNew(func(c *SavedConnection) { c.TLS = tt.stored })
			require.NoError(t, c.ApplyUpdate(&SavedConnectionUpdate{TLS: tt.update}))
			assert.Equal(t, tt.want, c.TLS)
		})
	}
}

// TestSavedConnection_SecretsStayWithTheirServers holds an edit, a test and an import to one rule.
func TestSavedConnection_SecretsStayWithTheirServers(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		saved, urls []string
		trusted     bool
	}{
		"the same servers":              {[]string{"nats://a:4222", "nats://b:4222"}, []string{"nats://a:4222", "nats://b:4222"}, true},
		"another order":                 {[]string{"nats://a:4222", "nats://b:4222"}, []string{"nats://b:4222", "nats://a:4222"}, true},
		"one server less":               {[]string{"nats://a:4222", "nats://b:4222"}, []string{"nats://b:4222"}, true},
		"written in another way":        {[]string{"nats://a:4222"}, []string{"A"}, true},
		"encrypted from now on":         {[]string{"nats://a"}, []string{"tls://a:4222"}, true},
		"a WebSocket with its port":     {[]string{"wss://a/nats"}, []string{"wss://a:443/nats/"}, true},
		"an address nobody can read":    {[]string{"nats://%zz"}, []string{"nats://%zz"}, true},
		"another host":                  {[]string{"nats://a:4222"}, []string{"nats://b:4222"}, false},
		"another port":                  {[]string{"nats://a:4222"}, []string{"nats://a:4223"}, false},
		"one more server":               {[]string{"nats://a:4222"}, []string{"nats://a:4222", "nats://b:4222"}, false},
		"no encryption any more":        {[]string{"tls://a:4222"}, []string{"nats://a:4222"}, false},
		"WebSocket instead of TCP":      {[]string{"nats://a:80"}, []string{"ws://a"}, false},
		"another path of the WebSocket": {[]string{"wss://a/nats"}, []string{"wss://a/other"}, false},
		"another query":                 {[]string{"wss://a/nats?to=a"}, []string{"wss://a/nats?to=b"}, false},
		"another unreadable address":    {[]string{"nats://%zz"}, []string{"nats://%zy"}, false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			saved := func() *SavedConnection {
				return SavedConnectionNew(func(c *SavedConnection) {
					c.URLs = tt.saved
					c.Auth = &AuthConfig{Method: AuthMethodToken, Token: new("t")}
				})
			}
			check := func(path string, err error) {
				if tt.trusted {
					require.NoError(t, err, path)
				} else {
					require.ErrorIs(t, err, errs.ErrConnectionSecretsForSavedServers, path)
				}
			}

			check("edit", saved().ApplyUpdate(&SavedConnectionUpdate{URLs: tt.urls}))
			_, err := saved().Tried(&TestConnectionRequest{URLs: tt.urls})
			check("test", err)
			_, dropped := saved().Replaced(&SavedConnectionCreate{URLs: tt.urls, Auth: &AuthConfig{Method: AuthMethodToken}})
			assert.Equal(t, !tt.trusted, dropped, "import")
		})
	}
}

func TestSavedConnection_ApplyUpdate_AnotherServerTakesSecretsEnteredAnew(t *testing.T) {
	t.Parallel()
	saved := func() *SavedConnection {
		return SavedConnectionNew(func(c *SavedConnection) {
			c.URLs = []string{"nats://a:4222"}
			c.Auth = &AuthConfig{Method: AuthMethodCredentials, Credentials: new("creds")}
			c.TLS = &TlsConfig{ClientCert: new("cert"), ClientKey: new("key")}
		})
	}
	creds, tls := &AuthConfig{Method: AuthMethodCredentials, Credentials: new("typed")}, &TlsConfig{ClientCert: new("cert"), ClientKey: new("typed")}
	tests := map[string]struct {
		update  SavedConnectionUpdate
		allowed bool
	}{
		"nothing entered":            {update: SavedConnectionUpdate{}},
		"the .creds file only":       {update: SavedConnectionUpdate{Auth: creds}},
		"the client key only":        {update: SavedConnectionUpdate{TLS: tls}},
		"a blank client key":         {update: SavedConnectionUpdate{Auth: creds, TLS: &TlsConfig{ClientCert: new("cert")}}},
		"both":                       {update: SavedConnectionUpdate{Auth: creds, TLS: tls}, allowed: true},
		"both groups removed":        {update: SavedConnectionUpdate{Auth: &AuthConfig{}, TLS: &TlsConfig{}}, allowed: true},
		"one entered, one removed":   {update: SavedConnectionUpdate{Auth: creds, TLS: &TlsConfig{}}, allowed: true},
		"another method, no TLS key": {update: SavedConnectionUpdate{Auth: &AuthConfig{Method: AuthMethodToken, Token: new("t")}, TLS: &TlsConfig{SkipVerify: true}}, allowed: true},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			c := saved()
			before := *c
			tt.update.Name, tt.update.URLs = new("renamed"), []string{"nats://b:4222"}
			err := c.ApplyUpdate(&tt.update)
			if tt.allowed {
				require.NoError(t, err)
				assert.Equal(t, tt.update.URLs, c.URLs)
				return
			}
			require.ErrorIs(t, err, errs.ErrConnectionSecretsForSavedServers)
			assert.Equal(t, before, *c, "a refused edit changes nothing")
			assert.Equal(t, saved().Auth, c.Auth)
			assert.Equal(t, saved().TLS, c.TLS)
		})
	}
}

func TestSavedConnection_PrimaryURL(t *testing.T) {
	t.Parallel()

	t.Run("WithURLs", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew(func(c *SavedConnection) {
			c.URLs = []string{"nats://a:4222", "nats://b:4222"}
		})
		assert.Equal(t, "nats://a:4222", c.PrimaryURL())
	})

	t.Run("Empty", func(t *testing.T) {
		t.Parallel()
		c := SavedConnectionNew()
		assert.Empty(t, c.PrimaryURL())
	})
}

func TestSavedConnection_URLsString(t *testing.T) {
	t.Parallel()

	c := SavedConnectionNew(func(c *SavedConnection) {
		c.URLs = []string{"nats://a:4222", "nats://b:4222", "nats://c:4222"}
	})
	assert.Equal(t, "nats://a:4222,nats://b:4222,nats://c:4222", c.URLsString())
}

func TestSavedConnectionsList(t *testing.T) {
	t.Parallel()

	l := &SavedConnectionsList{
		Cursor: "abc", Limit: new(int64(10)),
	}
	assert.Equal(t, "abc", l.Cursor)
	assert.Equal(t, int64(10), l.GetLimit())
}

func TestSavedConnection_SameLink(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		in   SavedConnectionUpdate
		want bool
	}{
		{name: "name", in: SavedConnectionUpdate{Name: new("prod")}, want: true},
		{name: "label and description", in: SavedConnectionUpdate{Description: new("d"), Label: &ConnectionLabel{Text: "PROD"}}, want: true},
		{name: "same servers", in: SavedConnectionUpdate{URLs: []string{"nats://a:4222"}}, want: true},
		{name: "servers", in: SavedConnectionUpdate{
			URLs: []string{"nats://b:4222"}, Auth: &AuthConfig{Method: AuthMethodUserPass, Username: new("app"), Password: new("old")},
		}},
		{name: "read-only", in: SavedConnectionUpdate{ReadOnly: new(true)}},
		{name: "password", in: SavedConnectionUpdate{Auth: &AuthConfig{Method: AuthMethodUserPass, Username: new("app"), Password: new("new")}}},
		{name: "domain", in: SavedConnectionUpdate{Connection: &ConnectionConfig{JetstreamDomain: new("hub")}}},
		{name: "reconnect", in: SavedConnectionUpdate{Reconnect: &ReconnectConfig{RetryOnFailedConnect: true}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			saved := &SavedConnection{
				Name:       "local",
				URLs:       []string{"nats://a:4222"},
				Auth:       &AuthConfig{Method: AuthMethodUserPass, Username: new("app"), Password: new("old")},
				Connection: &ConnectionConfig{JetstreamDomain: new("leaf")},
				Reconnect:  &ReconnectConfig{MaxReconnects: new(int32(5))},
			}
			before := *saved

			require.NoError(t, saved.ApplyUpdate(&tt.in))

			assert.Equal(t, tt.want, before.SameLink(saved))
		})
	}
}
