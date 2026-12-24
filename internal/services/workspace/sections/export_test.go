// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
)

const secretSubstrings = "password token nkey credentials jwt clientKey clientCert privatekey"

// assertNoSecrets fails if the payload contains any secret-looking key or supplied secret value.
func assertNoSecrets(t *testing.T, payload []byte, values ...string) {
	t.Helper()
	lower := strings.ToLower(string(payload))
	for kw := range strings.FieldsSeq(secretSubstrings) {
		assert.NotContainsf(t, lower, kw, "export must not contain %q", kw)
	}
	for _, v := range values {
		assert.NotContainsf(t, string(payload), v, "export must not contain secret value %q", v)
	}
}

func TestConnectionsExport_HasNoSecrets(t *testing.T) {
	t.Parallel()
	conn := &entities.SavedConnection{
		Name: "prod",
		URLs: []string{"nats://prod:4222"},
		Auth: &entities.AuthConfig{
			Method:      entities.AuthMethodUserPass,
			Username:    new("admin"),
			Password:    new("super-secret-pw"),
			Token:       new("tok-123"),
			NkeySeed:    new("SU-nkey"),
			Credentials: new("creds-blob"),
			JWT:         new("jwt-blob"),
		},
		TLS: &entities.TlsConfig{
			CaCert:     new("-----CA-----"),
			ClientCert: new("-----CLIENT-CERT-----"),
			ClientKey:  new("-----PRIVATEKEY-----"),
			SkipVerify: true,
		},
	}
	payload, err := json.Marshal(newItemsPayload([]connectionItem{redactConnection(conn)}))
	require.NoError(t, err)

	assertNoSecrets(t, payload,
		"super-secret-pw", "tok-123", "SU-nkey", "creds-blob", "jwt-blob", "-----CLIENT-CERT-----", "-----PRIVATEKEY-----")

	// Non-secret fields survive.
	s := string(payload)
	assert.Contains(t, s, "prod")
	assert.Contains(t, s, "admin")        // username is not secret
	assert.Contains(t, s, "-----CA-----") // public CA cert is shareable
}

func TestProtoSourcesExport_HasNoToken(t *testing.T) {
	t.Parallel()
	src := &entities.ProtoSource{
		Name:       "git-src",
		SourceType: entities.SourceTypeGit,
		Repository: "https://github.com/acme/proto.git",
		Token:      new("ghp_supersecret"),
	}
	payload, err := json.Marshal(newItemsPayload([]protoSourceItem{redactProtoSource(src)}))
	require.NoError(t, err)
	assertNoSecrets(t, payload, "ghp_supersecret")
	assert.Contains(t, string(payload), "git-src")
	assert.Contains(t, string(payload), "acme/proto.git")
}

// TestConnectionsExport_KeepsNonSecretConfig checks that the connection, reconnect and ping settings go into the file.
func TestConnectionsExport_KeepsNonSecretConfig(t *testing.T) {
	t.Parallel()
	conn := &entities.SavedConnection{
		Name: "tuned",
		URLs: []string{"nats://h:4222"},
		Auth: &entities.AuthConfig{Method: entities.AuthMethodToken, Token: new("tok-secret")},
		Connection: &entities.ConnectionConfig{
			ConnectionName: new("my-client"),
			NoEcho:         true,
		},
		Reconnect: &entities.ReconnectConfig{MaxReconnects: new(int32(7))},
		Ping:      &entities.PingConfig{MaxPingsOutstanding: new(int32(3))},
	}
	item := redactConnection(conn)
	require.NotNil(t, item.Connection)
	assert.Equal(t, "my-client", *item.Connection.ConnectionName)
	assert.True(t, item.Connection.NoEcho)
	require.NotNil(t, item.Reconnect)
	assert.Equal(t, int32(7), *item.Reconnect.MaxReconnects)
	require.NotNil(t, item.Ping)
	assert.Equal(t, int32(3), *item.Ping.MaxPingsOutstanding)

	payload, err := json.Marshal(newItemsPayload([]connectionItem{item}))
	require.NoError(t, err)
	assertNoSecrets(t, payload, "tok-secret")
}

func TestConnectionsExport_KeepsReadOnlyAndLabel(t *testing.T) {
	t.Parallel()
	item := redactConnection(&entities.SavedConnection{
		Name:     "prod",
		URLs:     []string{"nats://h:4222"},
		ReadOnly: true,
		Label:    &entities.ConnectionLabel{Text: "PROD", Color: entities.LabelColorRed},
	})

	create := convert.Convert(item, &entities.SavedConnectionCreate{})
	assert.True(t, create.ReadOnly)
	require.NotNil(t, create.Label)
	assert.Equal(t, entities.ConnectionLabel{Text: "PROD", Color: entities.LabelColorRed}, *create.Label)
}

// TestRedactConnection_ConverterRoundTrip pins what the converter actually
// copies. Structural redaction only holds if the non-secret fields survive and
// the secret ones do not, and a silent field-name mismatch would break either
// half without failing to compile.
func TestRedactConnection_ConverterRoundTrip(t *testing.T) {
	t.Parallel()

	conn := &entities.SavedConnection{
		Name:        "full",
		Description: new("desc"),
		URLs:        []string{"nats://bob:url-secret@h1:4222", "nats://h2:4222"},
		Auth: &entities.AuthConfig{
			Method:      entities.AuthMethodUserPass,
			Username:    new("bob"),
			Password:    new("pw-secret"),
			Token:       new("tok-secret"),
			NkeySeed:    new("seed-secret"),
			Credentials: new("creds-secret"),
			JWT:         new("jwt-secret"),
		},
		TLS: &entities.TlsConfig{
			CaCert:     new("ca-public"),
			ClientCert: new("clientcert-secret"),
			ClientKey:  new("clientkey-secret"),
			SkipVerify: true,
			TlsFirst:   true,
		},
	}

	item := redactConnection(conn)

	assert.Equal(t, "full", item.Name)
	require.NotNil(t, item.Description)
	assert.Equal(t, "desc", *item.Description)

	require.NotNil(t, item.Auth, "auth projection must be populated")
	assert.Equal(t, entities.AuthMethodUserPass, item.Auth.Method)
	require.NotNil(t, item.Auth.Username)
	assert.Equal(t, "bob", *item.Auth.Username)

	require.NotNil(t, item.TLS, "tls projection must be populated")
	require.NotNil(t, item.TLS.CaCert)
	assert.Equal(t, "ca-public", *item.TLS.CaCert)
	assert.True(t, item.TLS.SkipVerify)
	assert.True(t, item.TLS.TlsFirst)

	assert.Equal(t, []string{"nats://h1:4222", "nats://h2:4222"}, item.URLs)

	payload, err := json.Marshal(newItemsPayload([]connectionItem{item}))
	require.NoError(t, err)
	assertNoSecrets(t, payload,
		"url-secret", "pw-secret", "tok-secret", "seed-secret",
		"creds-secret", "jwt-secret", "clientcert-secret", "clientkey-secret")

	// Import side: the same shape must rebuild the create DTO without inventing
	// credentials the export never carried.
	create := convert.Convert(item, &entities.SavedConnectionCreate{})
	assert.Equal(t, "full", create.Name)
	assert.Equal(t, []string{"nats://h1:4222", "nats://h2:4222"}, create.URLs)
	require.NotNil(t, create.Auth)
	assert.Equal(t, entities.AuthMethodUserPass, create.Auth.Method)
	require.NotNil(t, create.Auth.Username)
	assert.Equal(t, "bob", *create.Auth.Username)
	assert.Nil(t, create.Auth.Password)
	assert.Nil(t, create.Auth.Token)
	assert.Nil(t, create.Auth.NkeySeed)
	assert.Nil(t, create.Auth.Credentials)
	assert.Nil(t, create.Auth.JWT)
	require.NotNil(t, create.TLS)
	assert.Nil(t, create.TLS.ClientCert)
	assert.Nil(t, create.TLS.ClientKey)
	assert.True(t, create.TLS.SkipVerify)
}

func TestRedactConnection_NoAuthOrTLS(t *testing.T) {
	t.Parallel()

	item := redactConnection(&entities.SavedConnection{
		Name: "bare",
		URLs: []string{"nats://h:4222"},
	})

	assert.Nil(t, item.Auth)
	assert.Nil(t, item.TLS)
	assert.Nil(t, convert.Convert(item, &entities.SavedConnectionCreate{}).Auth)
}
