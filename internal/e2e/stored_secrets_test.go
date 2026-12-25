// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"net"
	"sync/atomic"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	connectionspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/connections"
	streamspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/streams"
	natstypes "github.com/dmit-4884/natscope/proto/gen/types/nats"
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
