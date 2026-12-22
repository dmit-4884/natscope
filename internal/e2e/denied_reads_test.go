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

	messagespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/messages"
	settingspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/settings/v1/settings"
	natstypes "github.com/dmit-4884/natscope/proto/gen/types/nats"
	settingstypes "github.com/dmit-4884/natscope/proto/gen/types/settings"
)

// TestListMessages_AnAccountThatMayNotReadGetsThePermission lists a stream with messages for an account that may inspect
// it and create consumers but not receive a message, with either fetch method of the settings.
func TestListMessages_AnAccountThatMayNotReadGetsThePermission(t *testing.T) {
	env := setupE2E(t)
	srv := startNATSWithOptions(t, func(o *server.Options) {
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
	connID := createTestConnection(t, env, "no-reads", srv.ClientURL(), &natstypes.AuthConfig{
		Method: natstypes.AuthMethod_AUTH_METHOD_USER_PASSWORD, Username: new("u"), Password: new("pw"),
	})

	for method, subject := range map[string]string{"consumer": "$JS.API.CONSUMER.MSG.NEXT.S.", "direct": "$JS.API.STREAM.MSG.GET.S"} {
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
