// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"encoding/base64"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"google.golang.org/protobuf/types/known/durationpb"

	managementpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/management"
	natstypes "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// TestPutKVKeyCreateOnlyKeepsAnExistingValue checks that create_only never overwrites a key.
func TestPutKVKeyCreateOnlyKeepsAnExistingValue(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := kvObjTestConn(t, env, "qa-kv-create-only")
	_, err := env.management.CreateKVBucket(ctx, connect.NewRequest(&managementpb.CreateKVBucketRequest{
		ConnectionId: connID, Config: &natstypes.KVBucketConfig{Bucket: "settings"},
	}))
	require.NoError(t, err)

	put := func(value string, revision uint64) error {
		_, putErr := env.management.PutKVKey(ctx, connect.NewRequest(&managementpb.PutKVKeyRequest{
			ConnectionId: connID, Bucket: "settings", Key: "limit", CreateOnly: true, Revision: revision,
			Payload: &managementpb.PutKVKeyRequest_Value{Value: base64.StdEncoding.EncodeToString([]byte(value))},
		}))
		return putErr
	}
	require.NoError(t, put("first", 0))

	err = put("second", 0)
	assert.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	assert.ErrorContains(t, err, "already exists")
	assert.NotContains(t, err.Error(), "TTL")
	assert.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(put("third", 1)), "create_only with a revision")

	got, err := env.management.GetKVKey(ctx, connect.NewRequest(&managementpb.GetKVKeyRequest{ConnectionId: connID, Bucket: "settings", Key: "limit"}))
	require.NoError(t, err)
	assert.Equal(t, base64.StdEncoding.EncodeToString([]byte("first")), got.Msg.GetEntry().GetValue())
}

// TestUpdateConsumerReplacesOnlyWhatIsSent checks that an absent patch keeps the backoff and metadata and an empty one
// removes them.
func TestUpdateConsumerReplacesOnlyWhatIsSent(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := kvObjTestConn(t, env, "qa-consumer-patch")
	createStream(t, env, connID, &managementpb.CreateStreamRequest{Name: "JOBS", Subjects: []string{"jobs.>"}})
	_, err := env.management.CreateConsumer(ctx, connect.NewRequest(&managementpb.CreateConsumerRequest{
		ConnectionId: connID, StreamName: "JOBS", Name: "worker", MaxDeliver: 5,
		BackOff:  []*durationpb.Duration{durationpb.New(time.Second), durationpb.New(time.Minute)},
		Metadata: map[string]string{"team": "core"},
	}))
	require.NoError(t, err)

	update := func(req *managementpb.UpdateConsumerRequest) *natstypes.ConsumerConfig {
		req.ConnectionId, req.StreamName, req.ConsumerName = connID, "JOBS", "worker"
		resp, updateErr := env.management.UpdateConsumer(ctx, connect.NewRequest(req))
		require.NoError(t, updateErr)
		return resp.Msg.GetConsumer().GetConfig()
	}
	kept := update(&managementpb.UpdateConsumerRequest{Description: new("edited")})
	assert.Len(t, kept.GetBackOff(), 2)
	assert.Equal(t, "core", kept.GetMetadata()["team"])

	cleared := update(&managementpb.UpdateConsumerRequest{BackOff: &managementpb.BackOffPatch{}, Metadata: &managementpb.MetadataPatch{}})
	assert.Empty(t, cleared.GetBackOff())
	assert.NotContains(t, cleared.GetMetadata(), "team")
}

// TestUpdateStreamReplacesOnlyWhatIsSent checks the same for the sources and metadata of a stream.
func TestUpdateStreamReplacesOnlyWhatIsSent(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := kvObjTestConn(t, env, "qa-stream-patch")
	createStream(t, env, connID, &managementpb.CreateStreamRequest{Name: "ORDERS", Subjects: []string{"orders.>"}})
	createStream(t, env, connID, &managementpb.CreateStreamRequest{
		Name: "ALL", Subjects: []string{"all.>"}, Metadata: map[string]string{"team": "core"},
		Sources: []*managementpb.StreamSourceConfig{{Name: "ORDERS"}},
	})

	update := func(req *managementpb.UpdateStreamRequest) *natstypes.StreamConfig {
		req.ConnectionId, req.StreamName = connID, "ALL"
		resp, err := env.management.UpdateStream(ctx, connect.NewRequest(req))
		require.NoError(t, err)
		return resp.Msg.GetStream().GetConfig()
	}
	kept := update(&managementpb.UpdateStreamRequest{Description: new("edited")})
	assert.Len(t, kept.GetSources(), 1)
	assert.Equal(t, "core", kept.GetMetadata()["team"])

	cleared := update(&managementpb.UpdateStreamRequest{Sources: &managementpb.StreamSourcesPatch{}, Metadata: &managementpb.MetadataPatch{}})
	assert.Empty(t, cleared.GetSources())
	assert.NotContains(t, cleared.GetMetadata(), "team")
}

func createStream(t *testing.T, env *e2eEnv, connID string, req *managementpb.CreateStreamRequest) {
	t.Helper()
	req.ConnectionId = connID
	_, err := env.management.CreateStream(t.Context(), connect.NewRequest(req))
	require.NoError(t, err)
}
