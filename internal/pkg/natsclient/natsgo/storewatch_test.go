// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// bucketCalls are the calls on a KV bucket and an object bucket of the same name.
func bucketCalls(c *Client, bucket string) map[string]func(ctx context.Context) error {
	object := entities.ObjectMeta{Name: "o"}
	return map[string]func(ctx context.Context) error{
		"CreateKVBucket": func(ctx context.Context) error {
			_, err := c.CreateKVBucket(ctx, entities.KVBucketConfig{Bucket: bucket})
			return err
		},
		"GetKVBucket": func(ctx context.Context) error { _, err := c.GetKVBucket(ctx, bucket); return err },
		"UpdateKVBucket": func(ctx context.Context) error {
			_, err := c.UpdateKVBucket(ctx, bucket, entities.KVBucketUpdateRequest{History: new(uint32(2))})
			return err
		},
		"PurgeKVBucket":  func(ctx context.Context) error { return c.PurgeKVBucket(ctx, bucket) },
		"DeleteKVBucket": func(ctx context.Context) error { return c.DeleteKVBucket(ctx, bucket) },
		"ListKVKeys": func(ctx context.Context) error {
			_, err := c.ListKVKeys(ctx, bucket, entities.KVKeysQuery{})
			return err
		},
		"WatchKV":         func(ctx context.Context) error { _, err := c.WatchKV(ctx, bucket, ""); return err },
		"GetKVKey":        func(ctx context.Context) error { _, err := c.GetKVKey(ctx, bucket, "k"); return err },
		"GetKVKeyHistory": func(ctx context.Context) error { _, err := c.GetKVKeyHistory(ctx, bucket, "k"); return err },
		"PutKVKey":        func(ctx context.Context) error { _, err := c.PutKVKey(ctx, bucket, "k", []byte("v"), 0); return err },
		"CreateKVKey": func(ctx context.Context) error {
			_, err := c.CreateKVKey(ctx, bucket, "new", []byte("v"), 0)
			return err
		},
		"DeleteKVKey": func(ctx context.Context) error { return c.DeleteKVKey(ctx, bucket, "k", 0) },
		"PurgeKVKey":  func(ctx context.Context) error { return c.PurgeKVKey(ctx, bucket, "k", 0) },
		"CreateObjectBucket": func(ctx context.Context) error {
			_, err := c.CreateObjectBucket(ctx, entities.ObjectBucketConfig{Bucket: bucket})
			return err
		},
		"GetObjectBucket":    func(ctx context.Context) error { _, err := c.GetObjectBucket(ctx, bucket); return err },
		"DeleteObjectBucket": func(ctx context.Context) error { return c.DeleteObjectBucket(ctx, bucket) },
		"SealObjectBucket":   func(ctx context.Context) error { return c.SealObjectBucket(ctx, bucket) },
		"ListObjects":        func(ctx context.Context) error { _, err := c.ListObjects(ctx, bucket); return err },
		"GetObject":          func(ctx context.Context) error { _, _, err := c.GetObject(ctx, bucket, "o"); return err },
		"OpenObject":         func(ctx context.Context) error { _, _, err := c.OpenObject(ctx, bucket, "o"); return err },
		"PutObjectStream": func(ctx context.Context) error {
			_, err := c.PutObjectStream(ctx, bucket, object, strings.NewReader("v"), -1)
			return err
		},
		"DeleteObject": func(ctx context.Context) error { return c.DeleteObject(ctx, bucket, "o") },
	}
}

func TestBucketNames_ALongOneIsRefusedBeforeItReachesTheServer(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)

	for name, call := range bucketCalls(c, strings.Repeat("b", 5000)) {
		err := call(t.Context())
		require.ErrorIs(t, err, errs.ErrNATSInvalidArgument, name)
		require.ErrorContains(t, err, "bucket name exceeds the maximum length", name)
	}

	require.NoError(t, c.conn.Flush())
	assert.True(t, c.IsConnected(), "the server closes a connection that sends a subject longer than its control line")
	assert.Zero(t, c.conn.Stats().Reconnects)

	longest := strings.Repeat("b", maxNATSNameLength-len(kvStreamPrefix))
	_, err := c.CreateKVBucket(t.Context(), entities.KVBucketConfig{Bucket: longest})
	require.NoError(t, err)
}

// restrictedClient dials, with the given permissions, a server that has a KV bucket and an object bucket named B, each
// with one entry.
func restrictedClient(t *testing.T, permissions *server.Permissions) (c *Client, admin jetstream.JetStream) {
	t.Helper()
	url := startTestServer(t, func(o *server.Options) {
		o.JetStream, o.StoreDir = true, t.TempDir()
		o.Users = []*server.User{
			{Username: "admin", Password: "pw"},
			{Username: "app", Password: "pw", Permissions: permissions},
		}
	})
	nc, err := nats.Connect(url, nats.UserInfo("admin", "pw"))
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	admin, err = jetstream.New(nc)
	require.NoError(t, err)
	kv, err := admin.CreateKeyValue(t.Context(), jetstream.KeyValueConfig{Bucket: "B"})
	require.NoError(t, err)
	_, err = kv.PutString(t.Context(), "k", "v")
	require.NoError(t, err)
	store, err := admin.CreateObjectStore(t.Context(), jetstream.ObjectStoreConfig{Bucket: "B"})
	require.NoError(t, err)
	_, err = store.PutString(t.Context(), "o", "v")
	require.NoError(t, err)

	conn, err := NewDialer().Dial(t.Context(), &entities.SavedConnection{
		URLs: []string{url},
		Auth: &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: new("app"), Password: new("pw")},
	})
	require.NoError(t, err)
	t.Cleanup(conn.Close)
	c, ok := conn.(*Client)
	require.True(t, ok)
	return c, admin
}

// requireDenied checks that call fails on the permission for subject, and at once: the server never answers a
// request it refuses.
func requireDenied(t *testing.T, name, subject string, call func(ctx context.Context) error) {
	t.Helper()
	start := time.Now()
	err := call(t.Context())
	permErr, ok := errors.AsType[*errs.NATSPermissionError](err)
	require.True(t, ok, "%s: %v", name, err)
	assert.Contains(t, permErr.Subject, subject, name)
	assert.Less(t, time.Since(start), 2*time.Second, "%s waits out its timeout", name)
}

func TestStores_ADeniedCallNamesThePermissionAtOnce(t *testing.T) {
	t.Parallel()

	t.Run("no access to the streams", func(t *testing.T) {
		t.Parallel()
		c, _ := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{Allow: []string{"$JS.API.INFO"}}})
		for name, call := range bucketCalls(c, "B") {
			requireDenied(t, name, "$JS.API.STREAM.", call)
		}
		requireDenied(t, "ListKVBuckets", "$JS.API.STREAM.LIST", func(ctx context.Context) error { _, err := c.ListKVBuckets(ctx); return err })
		requireDenied(t, "ListObjectBuckets", "$JS.API.STREAM.LIST", func(ctx context.Context) error { _, err := c.ListObjectBuckets(ctx); return err })
	})

	t.Run("no access to the entries", func(t *testing.T) {
		t.Parallel()
		c, _ := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{
			Allow: []string{">"},
			Deny:  []string{"$JS.API.DIRECT.GET.>", "$JS.API.CONSUMER.>", "$JS.API.STREAM.PURGE.>", "$JS.API.STREAM.UPDATE.>", "$KV.>", "$O.*.C.>"},
		}})
		listed, err := c.ListObjectBuckets(t.Context())
		require.NoError(t, err)
		require.Len(t, listed, 1)
		assert.Equal(t, "B", listed[0].Bucket)
		assert.Nil(t, listed[0].Objects, "objects it may not read")

		calls := bucketCalls(c, "B")
		for name, subject := range map[string]string{
			"GetKVKey": "$JS.API.DIRECT.GET.KV_B", "GetKVKeyHistory": "$JS.API.DIRECT.GET.KV_B", "ListKVKeys": "$JS.API.CONSUMER.CREATE.KV_B",
			"WatchKV": "$JS.API.CONSUMER.CREATE.KV_B", "PutKVKey": "$KV.B.k", "CreateKVKey": "$KV.B.new", "DeleteKVKey": "$KV.B.k", "PurgeKVKey": "$KV.B.k",
			"UpdateKVBucket": "$JS.API.STREAM.UPDATE.KV_B", "ListObjects": "$JS.API.DIRECT.GET.OBJ_B", "GetObject": "$JS.API.DIRECT.GET.OBJ_B",
			"OpenObject": "$JS.API.DIRECT.GET.OBJ_B", "PutObjectStream": "$JS.API.DIRECT.GET.OBJ_B", "DeleteObject": "$JS.API.DIRECT.GET.OBJ_B",
			"SealObjectBucket": "$JS.API.STREAM.UPDATE.OBJ_B",
		} {
			requireDenied(t, name, subject, calls[name])
		}
	})

	t.Run("no access to the object chunks", func(t *testing.T) {
		t.Parallel()
		c, _ := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{Allow: []string{">"}, Deny: []string{"$O.*.C.>"}}})
		calls := bucketCalls(c, "B")
		requireDenied(t, "PutObjectStream", "$O.B.C.", calls["PutObjectStream"])
	})
}

func TestPutObject_ADeniedDescriptionLeavesNoChunks(t *testing.T) {
	t.Parallel()
	c, admin := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{Allow: []string{">"}, Deny: []string{"$O.*.M.>"}}})
	stream, err := admin.Stream(t.Context(), objectStreamPrefix+"B")
	require.NoError(t, err)
	before := storedMessages(t, stream)

	_, err = putObject(t.Context(), c, "B", entities.ObjectMeta{Name: "new"}, []byte("v"))

	permErr, ok := errors.AsType[*errs.NATSPermissionError](err)
	require.True(t, ok, "%v", err)
	assert.Contains(t, permErr.Subject, "$O.B.M.")
	assert.Equal(t, before, storedMessages(t, stream))
}

// TestGetKVKey_ADeniedKeyDoesNotFailReadsOfOthers reads a denied and an allowed key of one bucket at the same time.
func TestGetKVKey_ADeniedKeyDoesNotFailReadsOfOthers(t *testing.T) {
	t.Parallel()
	c, _ := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{
		Allow: []string{">"}, Deny: []string{"$JS.API.DIRECT.GET.KV_B.$KV.B.secret"},
	}})
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
				_, _ = c.GetKVKey(t.Context(), "B", "secret")
			}
		}
	}()
	for range 300 {
		_, err := c.GetKVKey(t.Context(), "B", "k")
		require.NoError(t, err)
	}
	close(stop)
	<-done
}

// TestPutKVKey_ADeniedReadOfTheKeyDoesNotStopTheWrite reads and writes one key that the user may only write.
func TestPutKVKey_ADeniedReadOfTheKeyDoesNotStopTheWrite(t *testing.T) {
	t.Parallel()
	c, _ := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{Allow: []string{">"}, Deny: []string{"$JS.API.DIRECT.GET.KV_B.>"}}})
	kv, err := c.jetStream.KeyValue(t.Context(), "B")
	require.NoError(t, err)
	watched, ok := kv.(*keyValueWatch)
	require.True(t, ok)

	for name, write := range map[string]func(kv *keyValueWatch) error{
		"Put":    func(kv *keyValueWatch) error { _, err := kv.Put(t.Context(), "k", []byte("v")); return err },
		"Update": func(kv *keyValueWatch) error { _, err := kv.Update(t.Context(), "k", []byte("v"), 1); return err },
		"Delete": func(kv *keyValueWatch) error { return kv.Delete(t.Context(), "k") },
		"Purge":  func(kv *keyValueWatch) error { return kv.Purge(t.Context(), "k") },
	} {
		refusing := &refusedReadKV{KeyValue: watched.KeyValue, refuse: func() {
			c.permWatch.HandleAsyncError(errors.New(`nats: Permissions Violation for Publish to "$JS.API.DIRECT.GET.KV_B.$KV.B.k"`))
		}}
		require.NoError(t, write(&keyValueWatch{KeyValue: refusing, bucket: "B", w: watched.w}), name)
	}
}

// refusedReadKV has every write run while the server refuses a read of the key.
type refusedReadKV struct {
	jetstream.KeyValue
	refuse func()
}

func (k *refusedReadKV) Put(ctx context.Context, _ string, _ []byte) (uint64, error) {
	k.refuse()
	return 1, ctx.Err()
}

func (k *refusedReadKV) Update(ctx context.Context, _ string, _ []byte, _ uint64) (uint64, error) {
	k.refuse()
	return 1, ctx.Err()
}

func (k *refusedReadKV) Delete(ctx context.Context, _ string, _ ...jetstream.KVDeleteOpt) error {
	k.refuse()
	return ctx.Err()
}

func (k *refusedReadKV) Purge(ctx context.Context, _ string, _ ...jetstream.KVDeleteOpt) error {
	k.refuse()
	return ctx.Err()
}

// TestPutObjectStream_ARefusalOfAnotherCallDoesNotStopIt lists the objects of a bucket, which the user may not, while an
// upload to it is under way.
func TestPutObjectStream_ARefusalOfAnotherCallDoesNotStopIt(t *testing.T) {
	t.Parallel()
	c, _ := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{Allow: []string{">"}, Deny: []string{"$JS.API.CONSUMER.>"}}})
	body, feed := io.Pipe()
	uploaded := make(chan error, 1)
	go func() {
		_, err := c.PutObjectStream(t.Context(), "B", entities.ObjectMeta{Name: "new"}, body, -1)
		uploaded <- err
	}()
	_, err := feed.Write([]byte("first part, "))
	require.NoError(t, err)

	requireDenied(t, "ListObjects", "$JS.API.CONSUMER.CREATE.OBJ_B", bucketCalls(c, "B")["ListObjects"])

	require.NoError(t, feed.Close())
	require.NoError(t, <-uploaded)
}

func TestMessages_ADeniedReadOrDeleteNamesThePermissionAtOnce(t *testing.T) {
	t.Parallel()
	c, admin := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{Allow: []string{">"}, Deny: []string{"$JS.API.STREAM.MSG.>"}}})
	_, err := admin.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	_, err = admin.Publish(t.Context(), "s.a", []byte("x"))
	require.NoError(t, err)

	requireDenied(t, "GetMessage", "$JS.API.STREAM.MSG.GET.S", func(ctx context.Context) error { _, err := c.GetMessage(ctx, "S", 1); return err })
	for _, secure := range []bool{false, true} {
		requireDenied(t, "DeleteMessage", "$JS.API.STREAM.MSG.DELETE.S", func(ctx context.Context) error { return c.DeleteMessage(ctx, "S", 1, secure) })
	}
}

// stuckLog holds every warning until read is closed, as a terminal on pause does.
type stuckLog struct {
	slog.Handler
	read <-chan struct{}
}

func (l stuckLog) Handle(_ context.Context, record slog.Record) error {
	if record.Level >= slog.LevelWarn {
		<-l.read
	}
	return nil
}

func TestDeniedCall_DoesNotWaitForTheLog(t *testing.T) {
	t.Parallel()
	url := startTestServer(t, func(o *server.Options) {
		o.Users = []*server.User{{
			Username: "app", Password: "pw", Permissions: &server.Permissions{Publish: &server.SubjectPermission{Deny: []string{"svc.>"}}},
		}}
	})
	read := make(chan struct{})
	dialer := &Dialer{logger: slog.New(stuckLog{Handler: slog.NewTextHandler(io.Discard, nil), read: read})}
	conn, err := dialer.Dial(t.Context(), &entities.SavedConnection{
		URLs: []string{url},
		Auth: &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: new("app"), Password: new("pw")},
	})
	require.NoError(t, err)
	t.Cleanup(conn.Close)
	t.Cleanup(func() { close(read) })

	requireDenied(t, "Request", "svc.echo", func(ctx context.Context) error {
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
		_, err := conn.Request(ctx, "svc.echo", nil, nil)
		return err
	})
}
