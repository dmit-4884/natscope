// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"testing"

	"connectrpc.com/connect"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	managementpb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/management"
)

// objectHTTP calls the object transfer route and returns the status and the body.
func objectHTTP(t *testing.T, env *e2eEnv, method, connID, bucket, name, more string, body io.Reader) (int, []byte) {
	t.Helper()
	query := url.Values{"connection": {connID}, "bucket": {bucket}, "name": {name}}.Encode() + more
	req, err := http.NewRequestWithContext(t.Context(), method, env.baseURL+"/api/objects?"+query, body)
	require.NoError(t, err)
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	got, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	return resp.StatusCode, got
}

// TestObjectUpload_ReplacesOnlyWhatItMay uploads over HTTP into a bucket with room for one object: with create=true an
// existing object stays, and an overwrite the bucket cannot hold next to the old version leaves that readable.
func TestObjectUpload_ReplacesOnlyWhatItMay(t *testing.T) {
	env := setupE2E(t)
	connID := kvObjTestConn(t, env, "object-uploads")
	js := jetStreamFor(t, env.natsURL)
	store, err := js.CreateObjectStore(t.Context(), jetstream.ObjectStoreConfig{Bucket: "SMALL", MaxBytes: 100_000})
	require.NoError(t, err)
	first, second := bytes.Repeat([]byte("1"), 60_000), bytes.Repeat([]byte("2"), 60_000)
	upload := func(more string, body io.Reader) (int, string) {
		t.Helper()
		status, answer := objectHTTP(t, env, http.MethodPut, connID, "SMALL", "dir/o", more, body)
		var problem struct{ Message string }
		if len(answer) > 0 {
			require.NoError(t, json.Unmarshal(answer, &problem))
		}
		return status, problem.Message
	}
	requireContent := func(want []byte) {
		t.Helper()
		status, got := objectHTTP(t, env, http.MethodGet, connID, "SMALL", "dir/o", "", nil)
		require.Equal(t, http.StatusOK, status)
		require.True(t, bytes.Equal(want, got), "got %d bytes", len(got))
	}

	status, _ := upload("&create=true", bytes.NewReader(first))
	require.Equal(t, http.StatusNoContent, status)
	requireContent(first)

	status, message := upload("&create=true", bytes.NewReader([]byte("small")))
	assert.Equal(t, http.StatusConflict, status)
	assert.Equal(t, "object already exists", message)
	requireContent(first)

	for name, body := range map[string]io.Reader{
		"a known length":    bytes.NewReader(second),
		"an unknown length": io.MultiReader(bytes.NewReader(second)),
	} {
		status, message = upload("", body)
		assert.Equal(t, http.StatusTooManyRequests, status, name)
		assert.Contains(t, message, "max_bytes", name)
		requireContent(first)
	}

	require.NoError(t, store.Delete(t.Context(), "dir/o"))
	status, _ = upload("&create=true", bytes.NewReader(second))
	require.Equal(t, http.StatusNoContent, status, "a deleted object does not count")
	requireContent(second)
	status, _ = upload("", bytes.NewReader([]byte("small")))
	require.Equal(t, http.StatusNoContent, status, "an ordinary upload replaces")
	requireContent([]byte("small"))
}

// TestObjectDownload_ADamagedObjectFails downloads an object whose metadata names another digest.
func TestObjectDownload_ADamagedObjectFails(t *testing.T) {
	env := setupE2E(t)
	connID := kvObjTestConn(t, env, "damaged-object")
	js := jetStreamFor(t, env.natsURL)
	store, err := js.CreateObjectStore(t.Context(), jetstream.ObjectStoreConfig{Bucket: "BAD"})
	require.NoError(t, err)
	info, err := store.PutString(t.Context(), "o", "content")
	require.NoError(t, err)
	other, err := store.PutString(t.Context(), "other", "other content")
	require.NoError(t, err)
	stream, err := js.Stream(t.Context(), "OBJ_BAD")
	require.NoError(t, err)
	meta, err := stream.GetLastMsgForSubject(t.Context(), "$O.BAD.M.bw==")
	require.NoError(t, err)
	_, err = js.Publish(t.Context(), meta.Subject, bytes.Replace(meta.Data, []byte(info.Digest), []byte(other.Digest), 1))
	require.NoError(t, err)

	status, answer := objectHTTP(t, env, http.MethodGet, connID, "BAD", "o", "", nil)

	assert.Equal(t, http.StatusInternalServerError, status)
	assert.Contains(t, string(answer), "the object is damaged")
}

// TestKVBuckets_APlainStreamIsNoBucket asks to delete a stream that only has the name of a bucket.
func TestKVBuckets_APlainStreamIsNoBucket(t *testing.T) {
	env := setupE2E(t)
	connID := kvObjTestConn(t, env, "plain-stream")
	js := jetStreamFor(t, env.natsURL)
	_, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "KV_orders", Subjects: []string{"orders.>"}, MaxMsgsPerSubject: 1})
	require.NoError(t, err)
	_, err = js.Publish(t.Context(), "orders.1", []byte("x"))
	require.NoError(t, err)

	listed, err := env.management.ListKVBuckets(t.Context(), connect.NewRequest(&managementpb.ListKVBucketsRequest{ConnectionId: connID}))
	require.NoError(t, err)
	assert.Empty(t, listed.Msg.GetBuckets())
	_, err = env.management.DeleteKVBucket(t.Context(), connect.NewRequest(&managementpb.DeleteKVBucketRequest{ConnectionId: connID, Bucket: "orders"}))
	assert.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	_, err = env.management.PurgeKVBucket(t.Context(), connect.NewRequest(&managementpb.PurgeKVBucketRequest{ConnectionId: connID, Bucket: "orders"}))
	assert.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))

	stream, err := js.Stream(t.Context(), "KV_orders")
	require.NoError(t, err)
	assert.EqualValues(t, 1, stream.CachedInfo().State.Msgs)
}
