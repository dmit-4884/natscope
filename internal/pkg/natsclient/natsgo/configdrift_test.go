// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func requireChanged(t *testing.T, err error, fields ...string) {
	t.Helper()
	var changed *errs.ConfigChangedError
	require.ErrorAs(t, err, &changed)
	assert.Equal(t, fields, changed.Fields)
}

// TestUpdateKVBucket_KeepsWhatOthersChanged edits the description of a bucket whose TTL and history somebody changes while
// the form is open.
func TestUpdateKVBucket_KeepsWhatOthersChanged(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	opened, err := c.CreateKVBucket(t.Context(), entities.KVBucketConfig{Bucket: "cfg", TTL: 20 * time.Second, History: 3})
	require.NoError(t, err)
	cfg := kvStreamConfig(t, js, "cfg")
	cfg.MaxAge, cfg.MaxMsgsPerSubject = 0, 20
	_, err = js.UpdateStream(t.Context(), cfg)
	require.NoError(t, err)
	update := entities.KVBucketUpdateRequest{Description: new("edited"), ExpectedInfo: opened.Raw}

	_, err = c.UpdateKVBucket(t.Context(), "cfg", update)
	requireChanged(t, err, "max_age", "max_msgs_per_subject")
	assert.Empty(t, kvStreamConfig(t, js, "cfg").Description)

	fresh, err := c.GetKVBucket(t.Context(), "cfg")
	require.NoError(t, err)
	update.ExpectedInfo = fresh.Raw
	info, err := c.UpdateKVBucket(t.Context(), "cfg", update)
	require.NoError(t, err)
	assert.Equal(t, "edited", info.Description)
	assert.Zero(t, info.TTL)
	assert.Equal(t, uint8(20), info.History)
}

func TestUpdateStreamAndConsumer_RefuseAnEditOfAnOlderConfiguration(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	const firstSeq = 1<<53 + 1
	stream, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "S", Subjects: []string{"s.>"}, FirstSeq: firstSeq})
	require.NoError(t, err)
	consumer, err := c.CreateConsumer(t.Context(), "S", entities.ConsumerCreateRequest{Name: "C"})
	require.NoError(t, err)

	streamEdit := entities.StreamUpdateRequest{Description: new("mine"), ExpectedInfo: stream.Raw}
	_, err = c.UpdateStream(t.Context(), "S", streamEdit)
	require.NoError(t, err, "nothing changed since")
	_, err = c.UpdateStream(t.Context(), "S", streamEdit)
	requireChanged(t, err, "description")

	theirs, err := js.Consumer(t.Context(), "S", "C")
	require.NoError(t, err)
	cfg := theirs.CachedInfo().Config
	cfg.MaxDeliver = 7
	_, err = js.UpdateConsumer(t.Context(), "S", cfg)
	require.NoError(t, err)
	_, err = c.UpdateConsumer(t.Context(), "S", "C", entities.ConsumerUpdateRequest{Description: new("mine"), ExpectedInfo: consumer.Raw})
	requireChanged(t, err, "max_deliver")
}

func TestCheckConfigBase(t *testing.T) {
	t.Parallel()
	const large = 1<<53 + 1
	config := func(firstSeq uint64, serverVersion string) jetstream.StreamConfig {
		return jetstream.StreamConfig{
			Name: "S", FirstSeq: firstSeq, Metadata: map[string]string{"team": "a", "_nats.ver": serverVersion},
		}
	}
	raw := func(cfg jetstream.StreamConfig) string {
		data, err := json.Marshal(jetstream.StreamInfo{Config: cfg})
		require.NoError(t, err)
		return string(data)
	}
	current := config(large, "2.15.3")

	require.NoError(t, checkConfigBase("", current))
	require.NoError(t, checkConfigBase(raw(config(large, "2.14.0")), current), "the server changes its own metadata")
	requireChanged(t, checkConfigBase(raw(config(large-1, "2.15.3")), current), "first_seq")
	require.ErrorIs(t, checkConfigBase("{}", current), errs.ErrNATSInvalidArgument)
	require.ErrorIs(t, checkConfigBase("nonsense", current), errs.ErrNATSInvalidArgument)
}
