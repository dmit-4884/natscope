// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"strings"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func rawJetStream(t *testing.T, url string) jetstream.JetStream {
	t.Helper()
	nc, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(nc.Close)
	js, err := jetstream.New(nc)
	require.NoError(t, err)
	return patientJetStream{js}
}

// patientJetStream waits for its turn to publish as long as a busy machine takes, instead of 200 ms.
type patientJetStream struct{ jetstream.JetStream }

func (js patientJetStream) PublishAsync(subject string, payload []byte, opts ...jetstream.PublishOpt) (jetstream.PubAckFuture, error) {
	return js.JetStream.PublishAsync(subject, payload, append(opts, jetstream.WithStallWait(30*time.Second))...)
}

func kvStreamConfig(t *testing.T, js jetstream.JetStream, bucket string) jetstream.StreamConfig {
	t.Helper()
	s, err := js.Stream(t.Context(), "KV_"+bucket)
	require.NoError(t, err)
	info, err := s.Info(t.Context())
	require.NoError(t, err)
	return info.Config
}

func TestCreateKVBucket_KeyTTLMarkersAndCompression(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)

	info, err := c.CreateKVBucket(t.Context(), entities.KVBucketConfig{
		Bucket: "cfg", LimitMarkerTTL: 5 * time.Second, Compression: true,
	})

	require.NoError(t, err)
	assert.Equal(t, 5*time.Second, info.LimitMarkerTTL)
	assert.True(t, info.IsCompressed)
	cfg := kvStreamConfig(t, rawJetStream(t, url), "cfg")
	assert.True(t, cfg.AllowMsgTTL, "per-key TTL needs AllowMsgTTL on the stream")
	assert.Equal(t, 5*time.Second, cfg.SubjectDeleteMarkerTTL)
	assert.Equal(t, jetstream.S2Compression, cfg.Compression)
}

func TestGetKVBucket_ReportsLimits(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateKVBucket(t.Context(), entities.KVBucketConfig{Bucket: "cfg", MaxValueSize: 1024, MaxBytes: 1 << 20})
	require.NoError(t, err)

	info, err := c.GetKVBucket(t.Context(), "cfg")

	require.NoError(t, err)
	assert.Equal(t, int32(1024), info.MaxValueSize)
	assert.Equal(t, int64(1<<20), info.MaxBytes)
	assert.Zero(t, info.LimitMarkerTTL)
}

func TestUpdateKVBucket_AppliesSettingsAndKeepsTheRest(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	kv, err := js.CreateKeyValue(t.Context(), jetstream.KeyValueConfig{
		Bucket:    "cfg",
		RePublish: &jetstream.RePublish{Source: ">", Destination: "repub.>"},
	})
	require.NoError(t, err)
	_, err = kv.PutString(t.Context(), "a", "1")
	require.NoError(t, err)

	info, err := c.UpdateKVBucket(t.Context(), "cfg", entities.KVBucketUpdateRequest{
		Description:    new("edited"),
		History:        new(uint32(5)),
		TTL:            new(30 * time.Second),
		MaxValueSize:   new(int32(2048)),
		MaxBytes:       new(int64(1 << 20)),
		Replicas:       new(1),
		Compression:    new(true),
		LimitMarkerTTL: new(2 * time.Second),
		Metadata:       map[string]string{"team": "core"},
	})

	require.NoError(t, err)
	assert.Equal(t, "edited", info.Description)
	assert.Equal(t, uint8(5), info.History)
	assert.Equal(t, 30*time.Second, info.TTL)
	assert.Equal(t, int32(2048), info.MaxValueSize)
	assert.Equal(t, int64(1<<20), info.MaxBytes)
	assert.True(t, info.IsCompressed)
	assert.Equal(t, 2*time.Second, info.LimitMarkerTTL)
	assert.Equal(t, "core", info.Metadata["team"])

	cfg := kvStreamConfig(t, js, "cfg")
	assert.Equal(t, 30*time.Second, cfg.Duplicates, "the duplicate window may not exceed a TTL under two minutes")
	require.NotNil(t, cfg.RePublish, "settings the edit does not cover stay")
	assert.Equal(t, "repub.>", cfg.RePublish.Destination)
	assert.True(t, cfg.DenyDelete)
	assert.True(t, cfg.AllowDirect)
	entry, err := kv.Get(t.Context(), "a")
	require.NoError(t, err)
	assert.Equal(t, "1", string(entry.Value()))
}

func TestUpdateKVBucket_KeepsACustomDuplicateWindow(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	_, err := js.CreateKeyValue(t.Context(), jetstream.KeyValueConfig{Bucket: "cfg"})
	require.NoError(t, err)
	cfg := kvStreamConfig(t, js, "cfg")
	cfg.Duplicates = 45 * time.Second
	_, err = js.UpdateStream(t.Context(), cfg)
	require.NoError(t, err)

	_, err = c.UpdateKVBucket(t.Context(), "cfg", entities.KVBucketUpdateRequest{TTL: new(time.Hour)})

	require.NoError(t, err)
	assert.Equal(t, 45*time.Second, kvStreamConfig(t, js, "cfg").Duplicates)
}

// TestSources_AcceptAStartTimeAtTheEndOfTime sends the last second of the year 9999 in a time zone where it is the year 10000.
func TestSources_AcceptAStartTimeAtTheEndOfTime(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	last := time.Date(9999, 12, 31, 23, 59, 59, 0, time.UTC).In(time.FixedZone("ahead", 3600))
	source := &entities.StreamSource{Name: "KV_cfg", OptStartTime: &last}

	_, err := c.CreateKVBucket(t.Context(), entities.KVBucketConfig{Bucket: "late", Mirror: source})
	require.NoError(t, err)
	assert.True(t, last.Equal(*kvStreamConfig(t, js, "late").Mirror.OptStartTime))

	created, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "S", Sources: []*entities.StreamSource{source}})
	require.NoError(t, err)
	assert.True(t, last.Equal(*created.Config.Sources[0].OptStartTime))

	updated, err := c.UpdateStream(t.Context(), "S", entities.StreamUpdateRequest{
		Sources: &[]*entities.StreamSource{source, {Name: "KV_other", OptStartTime: &last}},
	})
	require.NoError(t, err)
	assert.True(t, last.Equal(*updated.Config.Sources[1].OptStartTime))
}

func TestUpdateKVBucket_ZeroLimitsMeanUnlimited(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateKVBucket(t.Context(), entities.KVBucketConfig{Bucket: "cfg", MaxValueSize: 10, MaxBytes: 1 << 20})
	require.NoError(t, err)

	_, err = c.UpdateKVBucket(t.Context(), "cfg", entities.KVBucketUpdateRequest{MaxValueSize: new(int32(0)), MaxBytes: new(int64(0))})

	require.NoError(t, err)
	cfg := kvStreamConfig(t, rawJetStream(t, url), "cfg")
	assert.Equal(t, int32(-1), cfg.MaxMsgSize)
	assert.Equal(t, int64(-1), cfg.MaxBytes)
	assert.Equal(t, 2*time.Minute, cfg.Duplicates)
}

func TestUpdateKVBucket_KeyTTLStaysOnceAllowed(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateKVBucket(t.Context(), entities.KVBucketConfig{Bucket: "cfg", LimitMarkerTTL: 5 * time.Second})
	require.NoError(t, err)

	_, err = c.UpdateKVBucket(t.Context(), "cfg", entities.KVBucketUpdateRequest{LimitMarkerTTL: new(time.Duration(0))})

	var verr *errs.NATSValidationError
	require.ErrorAs(t, err, &verr)
	assert.Contains(t, verr.Description, "per-key TTL")

	info, err := c.UpdateKVBucket(t.Context(), "cfg", entities.KVBucketUpdateRequest{LimitMarkerTTL: new(time.Minute)})
	require.NoError(t, err)
	assert.Equal(t, time.Minute, info.LimitMarkerTTL)
}

func TestPurgeKVBucket_RemovesEveryKeyAndKeepsTheBucket(t *testing.T) {
	t.Parallel()
	c, kv := kvWithKeys(t, "cfg", "a", "b.c", "d")

	require.NoError(t, c.PurgeKVBucket(t.Context(), "cfg"))

	list, err := c.ListKVKeys(t.Context(), "cfg", entities.KVKeysQuery{})
	require.NoError(t, err)
	assert.Empty(t, list.Keys)
	_, err = kv.Get(t.Context(), "a")
	require.Error(t, err)
	_, err = kv.PutString(t.Context(), "a", "again")
	require.NoError(t, err, "the bucket stays usable")
}

func TestPurgeKVBucket_RefusesWhatIsNotABucket(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := rawJetStream(t, url).CreateStream(t.Context(), jetstream.StreamConfig{Name: "KV_plain", Subjects: []string{"plain.>"}})
	require.NoError(t, err)

	require.ErrorIs(t, c.PurgeKVBucket(t.Context(), "plain"), errs.ErrNotAKVOrObjectBucket)
	require.ErrorIs(t, c.PurgeKVBucket(t.Context(), "missing"), errs.ErrBucketNotFound)
}

func TestUpdateKVBucket_RefusesWhatIsNotABucket(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := rawJetStream(t, url).CreateStream(t.Context(), jetstream.StreamConfig{Name: "KV_plain", Subjects: []string{"plain.>"}})
	require.NoError(t, err)

	_, err = c.UpdateKVBucket(t.Context(), "plain", entities.KVBucketUpdateRequest{History: new(uint32(1))})
	require.ErrorIs(t, err, errs.ErrNotAKVOrObjectBucket)

	_, err = c.UpdateKVBucket(t.Context(), "missing", entities.KVBucketUpdateRequest{History: new(uint32(1))})
	require.ErrorIs(t, err, errs.ErrBucketNotFound)
}

// TestKVBuckets_AStreamWithTheNameOfOneIsNone has a stream that nats.go takes for a bucket: KV_orders, with a limit of
// messages per subject.
func TestKVBuckets_AStreamWithTheNameOfOneIsNone(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name   string
		config jetstream.StreamConfig
	}{
		{"other subjects", jetstream.StreamConfig{Subjects: []string{"orders.>"}}},
		{"subjects besides the keys", jetstream.StreamConfig{Subjects: []string{"$KV.orders.>", "orders.>"}}},
		{"the keys of another bucket", jetstream.StreamConfig{Subjects: []string{"$KV.orders2.>"}}},
		{"a mirror of a stream", jetstream.StreamConfig{Mirror: &jetstream.StreamSource{Name: "ORDERS"}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			_, url := jetStreamServer(t)
			c := dialClient(t, url)
			js := rawJetStream(t, url)
			cfg := tt.config
			cfg.Name, cfg.MaxMsgsPerSubject = "KV_orders", 1
			if cfg.Mirror != nil {
				_, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: cfg.Mirror.Name, Subjects: []string{"orders.>"}})
				require.NoError(t, err)
			}
			stream, err := js.CreateStream(t.Context(), cfg)
			require.NoError(t, err)
			if cfg.Mirror == nil {
				_, err = js.Publish(t.Context(), strings.TrimSuffix(cfg.Subjects[len(cfg.Subjects)-1], ">")+"1", []byte("x"))
				require.NoError(t, err)
			}
			before := storedMessages(t, stream)

			buckets, err := c.ListKVBuckets(t.Context())
			require.NoError(t, err)
			assert.Empty(t, buckets)
			_, err = c.GetKVBucket(t.Context(), "orders")
			require.ErrorIs(t, err, errs.ErrNotAKVOrObjectBucket)
			_, err = c.UpdateKVBucket(t.Context(), "orders", entities.KVBucketUpdateRequest{History: new(uint32(5))})
			require.ErrorIs(t, err, errs.ErrNotAKVOrObjectBucket)
			require.ErrorIs(t, c.PurgeKVBucket(t.Context(), "orders"), errs.ErrNotAKVOrObjectBucket)
			require.ErrorIs(t, c.DeleteKVBucket(t.Context(), "orders"), errs.ErrNotAKVOrObjectBucket)

			assert.Equal(t, before, storedMessages(t, stream))
			assert.EqualValues(t, 1, kvStreamConfig(t, js, "orders").MaxMsgsPerSubject)
		})
	}
}

func TestKVBuckets_MirrorsAndSourcedBucketsAreBuckets(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	origin := &entities.StreamSource{Name: "CONFIG"}
	for _, config := range []entities.KVBucketConfig{
		{Bucket: "CONFIG"}, {Bucket: "MIRROR", Mirror: origin}, {Bucket: "SOURCED", Sources: []*entities.StreamSource{origin}},
	} {
		_, err := c.CreateKVBucket(t.Context(), config)
		require.NoError(t, err)
	}
	buckets, err := c.ListKVBuckets(t.Context())
	require.NoError(t, err)
	assert.Len(t, buckets, 3)

	for _, bucket := range []string{"MIRROR", "SOURCED"} {
		_, err := c.UpdateKVBucket(t.Context(), bucket, entities.KVBucketUpdateRequest{Description: new("edited")})
		require.NoError(t, err, bucket)
		require.NoError(t, c.PurgeKVBucket(t.Context(), bucket), bucket)
		require.NoError(t, c.DeleteKVBucket(t.Context(), bucket), bucket)
	}
}
