// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	badrequestv1 "github.com/altessa-s/proto-gen-go/io/altessa/badrequest/v1"
	managementpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/management"
)

// TestPurge_RefusesWhatWouldEmptyTheStream checks a script that computes the sequence to purge up to and gets 0: NATS
// reads that as no limit and removes everything.
func TestPurge_RefusesWhatWouldEmptyTheStream(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()
	connID := createTestConnection(t, env, "purge", env.natsURL, nil)
	js := jetStreamFor(t, env.natsURL)
	addStream(t, js, "PURGED", "purged")
	for range 3 {
		_, err := js.Publish(ctx, "purged", []byte("x"))
		require.NoError(t, err)
	}

	for name, tt := range map[string]struct {
		sequence, keep *uint64
		code, message  string
	}{
		"sequence 0":            {sequence: new(uint64(0)), code: "INVALID_MIN_LENGTH_OR_VALUE", message: "must be greater than 0"},
		"sequence 0 and keep":   {sequence: new(uint64(0)), keep: new(uint64(2)), code: "MUTUALLY_EXCLUSIVE_FIELDS", message: "not both"},
		"a sequence and a keep": {sequence: new(uint64(2)), keep: new(uint64(2)), code: "MUTUALLY_EXCLUSIVE_FIELDS", message: "not both"},
	} {
		_, purgeErr := env.management.PurgeStream(ctx, connect.NewRequest(&managementpb.PurgeStreamRequest{
			ConnectionId: connID, StreamName: "PURGED", Sequence: tt.sequence, Keep: tt.keep,
		}))
		_, countErr := env.management.CountPurge(ctx, connect.NewRequest(&managementpb.CountPurgeRequest{
			ConnectionId: connID, StreamName: "PURGED", Sequence: tt.sequence, Keep: tt.keep,
		}))
		for call, err := range map[string]error{"purge": purgeErr, "count": countErr} {
			require.Error(t, err, "%s with %s", call, name)
			assert.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), "%s with %s", call, name)
			assert.Contains(t, violationCodes(t, err), tt.code, "%s with %s", call, name)
			assert.Contains(t, violationMessages(t, err), tt.message, "%s with %s", call, name)
		}
	}
	stream, err := js.Stream(ctx, "PURGED")
	require.NoError(t, err)
	assert.EqualValues(t, 3, stream.CachedInfo().State.Msgs)

	purged, err := env.management.PurgeStream(ctx, connect.NewRequest(&managementpb.PurgeStreamRequest{
		ConnectionId: connID, StreamName: "PURGED", Sequence: new(uint64(3)),
	}))
	require.NoError(t, err)
	assert.EqualValues(t, 2, purged.Msg.GetPurged())
}

// violationMessages joins what the refused fields of a request say.
func violationMessages(t *testing.T, err error) string {
	t.Helper()
	var connErr *connect.Error
	require.ErrorAs(t, err, &connErr)
	var text string
	for _, detail := range connErr.Details() {
		if value, valueErr := detail.Value(); valueErr == nil {
			if refused, ok := value.(*badrequestv1.BadRequest); ok {
				for _, violation := range refused.GetFieldViolations() {
					text += violation.GetMessage() + "\n"
				}
			}
		}
	}
	return text
}
