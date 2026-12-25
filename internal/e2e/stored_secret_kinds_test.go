// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"slices"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"google.golang.org/genproto/googleapis/api/annotations"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"

	connectionspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/connections"
	natstypes "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// secretFields lists the fields of message that the API takes and never gives back.
func secretFields(message proto.Message) (secrets []protoreflect.FieldDescriptor) {
	fields := message.ProtoReflect().Descriptor().Fields()
	for i := range fields.Len() {
		behavior, _ := proto.GetExtension(fields.Get(i).Options(), annotations.E_FieldBehavior).([]annotations.FieldBehavior)
		if slices.Contains(behavior, annotations.FieldBehavior_INPUT_ONLY) {
			secrets = append(secrets, fields.Get(i))
		}
	}
	return secrets
}

// TestStoredSecrets_EveryKindStaysWithItsServers takes the kinds from the API, so a new one is held to the rule too.
func TestStoredSecrets_EveryKindStaysWithItsServers(t *testing.T) {
	env := setupE2E(t)
	other, calls := countedServer(t)
	kinds := append(secretFields(&natstypes.AuthConfig{}), secretFields(&natstypes.TlsConfig{})...)
	require.GreaterOrEqual(t, len(kinds), 6)
	for _, kind := range kinds {
		t.Run(string(kind.Name()), func(t *testing.T) {
			request := &connectionspb.CreateConnectionRequest{Name: string(kind.Name()), Urls: []string{env.natsURL}}
			auth := &natstypes.AuthConfig{Method: natstypes.AuthMethod_AUTH_METHOD_CREDENTIALS}
			tls := &natstypes.TlsConfig{ClientCert: new("certificate")}
			if kind.Parent() == auth.ProtoReflect().Descriptor() {
				auth.ProtoReflect().Set(kind, protoreflect.ValueOfString("stored"))
				request.Auth = auth
			} else {
				tls.ProtoReflect().Set(kind, protoreflect.ValueOfString("stored"))
				request.Tls = tls
			}
			created, err := env.connections.CreateConnection(t.Context(), connect.NewRequest(request))
			require.NoError(t, err)
			id := created.Msg.GetConnection().GetId()

			_, updateErr := env.connections.UpdateConnection(t.Context(), connect.NewRequest(&connectionspb.UpdateConnectionRequest{Id: id, Urls: []string{other}}))
			_, testErr := env.connections.TestConnection(t.Context(), connect.NewRequest(&connectionspb.TestConnectionRequest{ConnectionId: &id, Urls: []string{other}}))
			for path, err := range map[string]error{"save": updateErr, "test": testErr} {
				require.Error(t, err, path)
				assert.Equal(t, "CONNECTION_SECRETS_FOR_SAVED_SERVERS", errorReason(t, err), path)
			}
		})
	}
	assert.Zero(t, calls.Load())
}
