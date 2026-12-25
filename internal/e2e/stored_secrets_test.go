// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"

	connectionspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/connections"
	streamspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/streams"
	sourcespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/proto/v1/sources"
	workspacepb "github.com/dmit-4884/natscope/proto/gen/services/grpc/workspace/v1/workspace"
	natstypes "github.com/dmit-4884/natscope/proto/gen/types/nats"
	protopb "github.com/dmit-4884/natscope/proto/gen/types/proto"
)

// countedServer listens like a server nobody should call and counts who does.
func countedServer(t *testing.T) (url string, calls *atomic.Int32) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = listener.Close() })
	calls = new(atomic.Int32)
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			calls.Add(1)
			_ = conn.Close()
		}
	}()
	return "nats://" + listener.Addr().String(), calls
}

// TestStoredSecrets_StayWithTheirServers checks that nobody who can call the API sends a stored password, which it never
// shows, to a server of their own: neither through the connection nor through a copy of it.
func TestStoredSecrets_StayWithTheirServers(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	other, calls := countedServer(t)

	login := &natstypes.AuthConfig{Method: natstypes.AuthMethod_AUTH_METHOD_USER_PASSWORD, Username: new("ann"), Password: new("stored")}
	created, err := env.connections.CreateConnection(ctx, connect.NewRequest(&connectionspb.CreateConnectionRequest{
		Name: "prod", Urls: []string{env.natsURL}, Auth: login,
	}))
	require.NoError(t, err)
	id := created.Msg.GetConnection().GetId()
	duplicated, err := env.connections.DuplicateConnection(ctx, connect.NewRequest(&connectionspb.DuplicateConnectionRequest{Id: id, Name: "copy"}))
	require.NoError(t, err)

	for name, id := range map[string]string{"connection": id, "copy": duplicated.Msg.GetConnection().GetId()} {
		_, testErr := env.connections.TestConnection(ctx, connect.NewRequest(&connectionspb.TestConnectionRequest{ConnectionId: &id, Urls: []string{other}}))
		_, updateErr := env.connections.UpdateConnection(ctx, connect.NewRequest(&connectionspb.UpdateConnectionRequest{Id: id, Urls: []string{env.natsURL, other}}))
		for path, err := range map[string]error{"test": testErr, "save": updateErr} {
			assert.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), "%s of the %s", path, name)
			assert.Equal(t, "CONNECTION_SECRETS_FOR_SAVED_SERVERS", errorReason(t, err), "%s of the %s", path, name)
			assert.ErrorContains(t, err, "the stored credentials go to the saved servers only: enter them again to use another server", "%s of the %s", path, name)
		}

		_, err = env.streams.ListStreams(ctx, connect.NewRequest(&streamspb.ListStreamsRequest{ConnectionId: id}))
		require.NoError(t, err, "the %s works as before", name)
	}
	assert.Zero(t, calls.Load())

	login.Password = new("typed")
	updated, err := env.connections.UpdateConnection(ctx, connect.NewRequest(&connectionspb.UpdateConnectionRequest{Id: id, Urls: []string{other}, Auth: login}))
	require.NoError(t, err)
	assert.Equal(t, []string{other}, updated.Msg.GetConnection().GetUrls())
	_, _ = env.streams.ListStreams(ctx, connect.NewRequest(&streamspb.ListStreamsRequest{ConnectionId: id}))
	assert.Eventually(t, func() bool { return calls.Load() > 0 }, 5*time.Second, 20*time.Millisecond, "the edited connection leads to the other server")
}

// TestStoredSecrets_LostOnesStayWithTheirServers moves connections and sources to another server while the vault is gone.
// The vault comes back later, and none of its secrets may go along.
func TestStoredSecrets_LostOnesStayWithTheirServers(t *testing.T) {
	dir := t.TempDir()
	file, aside := filepath.Join(dir, "secrets.vault"), filepath.Join(t.TempDir(), "secrets.vault")
	start := func() *e2eEnv {
		return setupE2EWith(t, func(cfg *appconfig.Config) {
			cfg.Storage.Local.DataDir = dir
			cfg.Secrets = &appconfig.SecretsConfig{Backend: "file"}
		})
	}
	stop := func(env *e2eEnv) { require.NoError(t, env.app.Stop(t.Context())) }
	ctx := t.Context()

	env := start()
	const saved, other = "nats://saved.example:4222", "nats://other.example:4222"
	const savedRepository, otherRepository = "https://saved.example/shop.git", "https://other.example/shop.git"
	const savedModule, otherModule = "saved.example/acme/shop", "other.example/acme/shop"
	connections, sources := map[string]string{}, map[string]string{}
	for _, name := range []string{"edited", "emptied", "imported", "renamed"} {
		created, err := env.connections.CreateConnection(ctx, connect.NewRequest(&connectionspb.CreateConnectionRequest{
			Name: name, Urls: []string{saved},
			Auth: &natstypes.AuthConfig{Method: natstypes.AuthMethod_AUTH_METHOD_USER_PASSWORD, Username: new("ann"), Password: new("stored")},
			Tls:  &natstypes.TlsConfig{ClientCert: new("certificate"), ClientKey: new("stored")},
		}))
		require.NoError(t, err)
		connections[name] = created.Msg.GetConnection().GetId()
	}
	for name, source := range map[string]struct {
		kind       protopb.SourceType
		repository string
	}{
		"edited git": {protopb.SourceType_SOURCE_TYPE_GIT, savedRepository}, "edited bsr": {protopb.SourceType_SOURCE_TYPE_BSR, savedModule},
		"imported git": {protopb.SourceType_SOURCE_TYPE_GIT, savedRepository}, "imported bsr": {protopb.SourceType_SOURCE_TYPE_BSR, savedModule},
	} {
		created, err := env.sources.CreateSource(ctx, connect.NewRequest(&sourcespb.CreateSourceRequest{
			Name: name, SourceType: source.kind, Repository: &source.repository, Token: new("stored"),
		}))
		require.NoError(t, err)
		sources[name] = created.Msg.GetSource().GetId()
	}
	stop(env)
	require.NoError(t, os.Rename(file, aside))

	env = start()
	update := func(name string, urls []string, auth *natstypes.AuthConfig, tls *natstypes.TlsConfig) error {
		_, err := env.connections.UpdateConnection(ctx, connect.NewRequest(&connectionspb.UpdateConnectionRequest{Id: connections[name], Urls: urls, Auth: auth, Tls: tls}))
		return err
	}
	typed := &natstypes.AuthConfig{Method: natstypes.AuthMethod_AUTH_METHOD_USER_PASSWORD, Username: new("ann"), Password: new("typed")}
	for what, err := range map[string]error{
		"nothing entered":       update("edited", []string{other}, nil, nil),
		"one more server":       update("edited", []string{saved, other}, nil, nil),
		"the password only":     update("edited", []string{other}, typed, nil),
		"the user name only":    update("edited", []string{other}, &natstypes.AuthConfig{Method: typed.GetMethod(), Username: new("bob")}, &natstypes.TlsConfig{}),
		"no login, certificate": update("emptied", []string{other}, &natstypes.AuthConfig{}, nil),
	} {
		require.Error(t, err, what)
		assert.Equal(t, "CONNECTION_SECRETS_FOR_SAVED_SERVERS", errorReason(t, err), what)
	}
	require.NoError(t, update("edited", []string{other}, typed, &natstypes.TlsConfig{}))
	require.NoError(t, update("emptied", []string{other}, &natstypes.AuthConfig{}, &natstypes.TlsConfig{}))
	_, err := env.connections.UpdateConnection(ctx, connect.NewRequest(&connectionspb.UpdateConnectionRequest{Id: connections["renamed"], Description: new("a note")}))
	require.NoError(t, err)
	_, err = env.connections.DuplicateConnection(ctx, connect.NewRequest(&connectionspb.DuplicateConnectionRequest{Id: connections["renamed"], Name: "copy"}))
	require.Error(t, err)
	assert.Equal(t, "CONNECTION_SECRETS_MISSING", errorReason(t, err))
	for name, repository := range map[string]string{"edited git": otherRepository, "edited bsr": otherModule} {
		_, err = env.sources.UpdateSource(ctx, connect.NewRequest(&sourcespb.UpdateSourceRequest{Id: sources[name], Repository: &repository}))
		require.NoError(t, err)
	}

	exported, err := env.workspace.ExportWorkspace(ctx, connect.NewRequest(&workspacepb.ExportWorkspaceRequest{}))
	require.NoError(t, err)
	// The other server for all but the connection that only got a note.
	payload := strings.ReplaceAll(string(exported.Msg.GetPayload()), "saved.example", "other.example")
	at := strings.Index(payload, `"renamed"`)
	require.Positive(t, at)
	payload = payload[:at] + strings.Replace(payload[at:], "other.example", "saved.example", 1)
	_, err = env.workspace.ImportWorkspace(ctx, connect.NewRequest(&workspacepb.ImportWorkspaceRequest{
		Payload: []byte(payload), Strategy: workspacepb.Strategy_STRATEGY_REPLACE,
	}))
	require.NoError(t, err)
	stop(env)
	require.NoError(t, os.Rename(aside, file))

	env = start()
	listed, err := env.connections.ListConnections(ctx, connect.NewRequest(&connectionspb.ListConnectionsRequest{}))
	require.NoError(t, err)
	require.Len(t, listed.Msg.GetConnections(), len(connections))
	for _, connection := range listed.Msg.GetConnections() {
		name := connection.GetName()
		stays := name == "renamed"
		assert.Equal(t, []string{map[bool]string{true: saved, false: other}[stays]}, connection.GetUrls(), name)
		assert.Equal(t, stays, connection.GetAuth().GetHasPassword(), "%s: the old password", name)
		// The password typed meanwhile went into the vault that has made way for the old one.
		assert.Equal(t, name == "edited", connection.GetSecretsMissing(), name)
	}
	for name, id := range sources {
		got, err := env.sources.GetSource(ctx, connect.NewRequest(&sourcespb.GetSourceRequest{Id: id}))
		require.NoError(t, err)
		assert.Contains(t, got.Msg.GetSource().GetRepository(), "other.example", name)
		assert.False(t, got.Msg.GetSource().GetHasToken(), "%s: the old token", name)
		assert.False(t, got.Msg.GetSource().GetSecretsMissing(), name)
	}
}
