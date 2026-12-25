// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/natsclient/natstest"

	"google.golang.org/protobuf/types/known/timestamppb"

	messagespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/messages"
	statspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/stats"
	settingspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/settings/v1/settings"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
	settingstypes "github.com/dmit-4884/natscope/proto/gen/types/settings"
)

// TestListMessages_AnAccountThatMayNotReadGetsThePermission lists a stream with messages for an account that may inspect
// it and create consumers but not receive a message, with either fetch method of the settings.
func TestListMessages_AnAccountThatMayNotReadGetsThePermission(t *testing.T) {
	env := setupE2E(t)
	srv := natstest.Start(t, func(o *server.Options) {
		o.JetStream = true
		o.StoreDir = t.TempDir()
		o.Users = []*server.User{
			{Username: "admin", Password: "pw"},
			{Username: "u", Password: "pw", Permissions: &server.Permissions{Publish: &server.SubjectPermission{
				Deny: []string{"$JS.API.CONSUMER.MSG.NEXT.>", "$JS.API.DIRECT.GET.>", "$JS.API.STREAM.MSG.GET.>"},
			}}},
		}
	})
	admin := jetStreamFor(t, srv.ClientURL(), nats.UserInfo("admin", "pw"))
	addStream(t, admin, "S", "s.>")
	_, err := admin.Publish(t.Context(), "s.a", []byte("x"))
	require.NoError(t, err)
	connID := createTestConnection(t, env, "no-reads", srv.ClientURL(), &natspb.AuthConfig{
		Method: natspb.AuthMethod_AUTH_METHOD_USER_PASSWORD, Username: new("u"), Password: new("pw"),
	})

	for method, subject := range map[string]string{"consumer": `"$JS.API.CONSUMER.MSG.NEXT.S.>"`, "direct": "$JS.API.STREAM.MSG.GET.S"} {
		_, err := env.settings.UpdateSettings(t.Context(), connect.NewRequest(&settingspb.UpdateSettingsRequest{
			Messages: &settingstypes.MessageSettings{FetchMethod: new(method)},
		}))
		require.NoError(t, err)
		start := time.Now()

		_, err = env.messages.ListMessages(t.Context(), connect.NewRequest(&messagespb.ListMessagesRequest{ConnectionId: connID, StreamName: "S"}))

		require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err), "%s: %v", method, err)
		assert.ErrorContains(t, err, subject, method)
		assert.Less(t, time.Since(start), 3*time.Second, method)
	}
}

// TestGetServerInfo_TellsNoPermissionFromNoJetStream asks a server with JetStream as a user who may not ask it, and one
// without JetStream.
func TestGetServerInfo_TellsNoPermissionFromNoJetStream(t *testing.T) {
	env := setupE2E(t)
	with := natstest.Start(t, func(o *server.Options) {
		o.JetStream = true
		o.StoreDir = t.TempDir()
		o.Users = []*server.User{{Username: "u", Password: "pw", Permissions: &server.Permissions{
			Publish: &server.SubjectPermission{Deny: []string{">"}},
		}}}
	})
	without := natstest.Start(t, func(*server.Options) {})
	info := func(connID string) *natspb.ServerInfo {
		resp, err := env.stats.GetServerInfo(t.Context(), connect.NewRequest(&statspb.GetServerInfoRequest{ConnectionId: connID}))
		require.NoError(t, err)
		return resp.Msg.GetServerInfo()
	}

	denied := info(createTestConnection(t, env, "denied", with.ClientURL(), &natspb.AuthConfig{
		Method: natspb.AuthMethod_AUTH_METHOD_USER_PASSWORD, Username: new("u"), Password: new("pw"),
	}))
	assert.False(t, denied.GetJetstream())
	assert.Equal(t, `no permission to publish to "$JS.API.INFO"`, denied.GetJetstreamError())
	assert.True(t, denied.GetCapabilities().GetMessageTtl(), "what the server supports does not depend on the user")

	absent := info(createTestConnection(t, env, "absent", without.ClientURL(), nil))
	assert.False(t, absent.GetJetstream())
	assert.Empty(t, absent.GetJetstreamError())
}

// TestListMessages_NamesTheRightToCreateConsumers lists a stream for a user without that right: the error names every
// consumer of the stream, as the name natscope makes up for its own one helps nobody to grant it.
func TestListMessages_NamesTheRightToCreateConsumers(t *testing.T) {
	env := setupE2E(t)
	srv := natstest.Start(t, func(o *server.Options) {
		o.JetStream = true
		o.StoreDir = t.TempDir()
		o.Users = []*server.User{
			{Username: "admin", Password: "pw"},
			{Username: "u", Password: "pw", Permissions: &server.Permissions{
				Publish: &server.SubjectPermission{Deny: []string{"$JS.API.CONSUMER.CREATE.>"}},
			}},
		}
	})
	admin := jetStreamFor(t, srv.ClientURL(), nats.UserInfo("admin", "pw"))
	addStream(t, admin, "S", "s.>")
	for range 3 {
		_, err := admin.Publish(t.Context(), "s.a", []byte("x"))
		require.NoError(t, err)
	}
	connID := createTestConnection(t, env, "no-consumers", srv.ClientURL(), &natspb.AuthConfig{
		Method: natspb.AuthMethod_AUTH_METHOD_USER_PASSWORD, Username: new("u"), Password: new("pw"),
	})
	_, err := env.settings.UpdateSettings(t.Context(), connect.NewRequest(&settingspb.UpdateSettingsRequest{
		Messages: &settingstypes.MessageSettings{FetchMethod: new("consumer")},
	}))
	require.NoError(t, err)

	for name, req := range map[string]*messagespb.ListMessagesRequest{
		"the newest":     {},
		"a subject":      {SubjectFilter: new("s.a")},
		"from a number":  {StartSeq: new(uint64(2)), Direction: messagespb.Direction_DIRECTION_FORWARD},
		"from this time": {StartTime: timestamppb.New(time.Now().Add(-time.Hour))},
	} {
		req.ConnectionId, req.StreamName = connID, "S"
		_, err := env.messages.ListMessages(t.Context(), connect.NewRequest(req))
		require.Equal(t, connect.CodePermissionDenied, connect.CodeOf(err), "%s: %v", name, err)
		assert.ErrorContains(t, err, `"$JS.API.CONSUMER.CREATE.S.>"`, name)
	}
}
