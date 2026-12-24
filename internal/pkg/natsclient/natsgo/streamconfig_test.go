// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// TestPatchConfig_KeepsWhatTheSDKDoesNotKnow edits a configuration of a server newer than the SDK.
func TestPatchConfig_KeepsWhatTheSDKDoesNotKnow(t *testing.T) {
	t.Parallel()
	raw := json.RawMessage(`{"name":"S","max_msgs":5,"brand_new":{"on":true},"first_seq":18446744073709551615,"republish":{"src":"a","dest":"b"},
		"sources":[{"name":"A","brand_new":1,"filter_subject":"a.>"},{"name":"B","brand_new":2}]}`)
	var before jetstream.StreamConfig
	require.NoError(t, json.Unmarshal(raw, &before))
	after := before
	after.MaxMsgs = 7
	after.RePublish = nil
	after.Sources = []*jetstream.StreamSource{{Name: "B", OptStartSeq: 3}, {Name: "A"}, {Name: "C"}}

	patched, err := patchConfig(raw, before, after)
	require.NoError(t, err)
	assert.JSONEq(t, `{"name":"S","max_msgs":7,"brand_new":{"on":true},"first_seq":18446744073709551615,
		"sources":[{"name":"B","brand_new":2,"opt_start_seq":3},{"name":"A","brand_new":1},{"name":"C"}]}`, string(patched))
}

func TestUpdateStream_ChangesWhatTheServerAllows(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	_, err := js.CreateStream(t.Context(), jetstream.StreamConfig{
		Name: "S", Subjects: []string{"s.>"}, Placement: &jetstream.Placement{Cluster: "C1", Tags: []string{"ssd"}}, FirstSeq: 50, NoAck: true,
		Sources: []*jetstream.StreamSource{{Name: "UP", Consumer: &jetstream.StreamConsumerSource{Name: "D", DeliverSubject: "d.up"}}},
	})
	require.NoError(t, err)
	stored := func() jetstream.StreamConfig {
		stream, streamErr := js.Stream(t.Context(), "S")
		require.NoError(t, streamErr)
		return stream.CachedInfo().Config
	}

	info, err := c.GetStreamInfo(t.Context(), "S")
	require.NoError(t, err)
	assert.Equal(t, &entities.Placement{Cluster: "C1", Tags: []string{"ssd"}}, info.Config.Placement)
	assert.NotContains(t, info.Raw, "stream_info_response")

	info, err = c.UpdateStream(t.Context(), "S", entities.StreamUpdateRequest{
		Retention: new(entities.RetentionInterest), DenyDelete: new(true), AllowRollup: new(true), NoAck: new(false),
		Placement: &entities.Placement{}, Subjects: &[]string{}, Sources: &[]*entities.StreamSource{{Name: "UP"}, {Name: "OTHER"}},
		ExpectedInfo: info.Raw,
	})
	require.NoError(t, err)
	assert.Nil(t, info.Config.Placement)
	config := stored()
	assert.Equal(t, jetstream.InterestPolicy, config.Retention)
	assert.True(t, config.DenyDelete)
	assert.True(t, config.AllowRollup)
	assert.False(t, config.NoAck)
	assert.Empty(t, config.Subjects)
	require.Len(t, config.Sources, 2)
	assert.Equal(t, "D", config.Sources[0].Consumer.Name, "the durable consumer of a source stays")

	_, err = c.UpdateStream(t.Context(), "S", entities.StreamUpdateRequest{DenyDelete: new(false)})
	require.ErrorContains(t, err, "can not cancel deny message deletes")
	_, err = c.GetStreamInfo(t.Context(), "NONE")
	require.ErrorIs(t, err, errs.ErrStreamNotFound)
	_, err = c.GetStreamInfo(t.Context(), "a.b")
	require.ErrorIs(t, err, errs.ErrNATSInvalidArgument)
}

func TestSubjectsOverlap_NamesTheStreams(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	create := func(name string, subjects ...string) error {
		_, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: name, Subjects: subjects})
		return err
	}
	require.NoError(t, create("ORDERS", "orders.>", "refunds"))
	require.NoError(t, create("PAY", "pay.*"))
	require.NoError(t, create("FREE", "free"))

	const want = "subjects overlap with ORDERS (orders.>, refunds); PAY (pay.*)"
	require.EqualError(t, create("OVER", "orders.created.*", "refunds", "pay.card"), want)
	_, err := c.UpdateStream(t.Context(), "FREE", entities.StreamUpdateRequest{Subjects: &[]string{"free", "orders.new", "pay.new"}})
	require.EqualError(t, err, want)
}

// TestCountPurge_CountsWhatAPurgeRemoves compares the count with what the server then purges, on streams with holes.
func TestCountPurge_CountsWhatAPurgeRemoves(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	fill := func(name string, retention jetstream.RetentionPolicy) {
		stream, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: name, Subjects: []string{name + ".>"}, Retention: retention})
		require.NoError(t, err)
		for i := range 20 {
			_, err = js.Publish(t.Context(), fmt.Sprintf("%s.%d.x", name, i%3), []byte("x"))
			require.NoError(t, err)
		}
		for _, seq := range []uint64{1, 5, 6, 12} {
			require.NoError(t, stream.DeleteMsg(t.Context(), seq))
		}
	}
	for i, req := range []entities.StreamPurgeRequest{
		{}, {Filter: ">"}, {Keep: 3}, {Keep: 100}, {Sequence: 1}, {Sequence: 8}, {Sequence: 12}, {Sequence: 100},
		{Filter: "%s.1.>"}, {Filter: "%s.1.>", Keep: 2}, {Filter: "%s.*.x", Keep: 5}, {Filter: "%s.2.x", Sequence: 10}, {Filter: "nothing"},
	} {
		for _, retention := range []jetstream.RetentionPolicy{jetstream.LimitsPolicy, jetstream.WorkQueuePolicy} {
			name := fmt.Sprintf("P%d-%d", i, retention)
			fill(name, retention)
			own := req
			if len(own.Filter) > 1 && own.Filter[0] == '%' {
				own.Filter = fmt.Sprintf(own.Filter, name)
			}
			count, err := c.CountPurge(t.Context(), name, own)
			if retention == jetstream.WorkQueuePolicy && own.Sequence > 0 && own.Filter != "" {
				require.ErrorIs(t, err, errs.ErrWorkQueueConsumerNotAllowed, "nothing is taken from a queue to count it")
				continue
			}
			require.NoError(t, err)
			purged, err := c.PurgeStream(t.Context(), name, own)
			require.NoError(t, err)
			assert.Equal(t, purged, count, "%s %+v", name, own)
		}
	}
	_, err := c.CountPurge(t.Context(), "P0-0", entities.StreamPurgeRequest{Sequence: 3, Keep: 3})
	require.ErrorIs(t, err, errs.ErrNATSInvalidArgument)
}

// TestCountOverLimits_CountsWhatTheServerRemoves saves the limits and compares.
func TestCountOverLimits_CountsWhatTheServerRemoves(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	js := rawJetStream(t, url)
	const early = 6
	for i, test := range []struct {
		limits      entities.StreamLimits
		want        uint64
		approximate bool
	}{
		{limits: entities.StreamLimits{}, want: 0},
		{limits: entities.StreamLimits{MaxMsgs: new(int64(4))}, want: 16},
		{limits: entities.StreamLimits{MaxMsgs: new(int64(4)), Discard: new(entities.DiscardNew)}, want: 0},
		{limits: entities.StreamLimits{MaxMsgs: new(int64(-1))}, want: 0},
		{limits: entities.StreamLimits{MaxMsgsPerSubject: new(int64(2))}, want: 14},
		{limits: entities.StreamLimits{MaxAge: new(time.Second)}, want: early},
		{limits: entities.StreamLimits{MaxBytes: new(int64(400))}, want: 10, approximate: true},
		{limits: entities.StreamLimits{Retention: new(entities.RetentionInterest)}, want: 20},
	} {
		t.Run(fmt.Sprint(i), func(t *testing.T) {
			t.Parallel()
			name := fmt.Sprintf("L%d", i)
			stream, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: name, Subjects: []string{name + ".*"}, Duplicates: 100 * time.Millisecond})
			require.NoError(t, err)
			for n := range 20 {
				if n == early {
					time.Sleep(1200 * time.Millisecond)
				}
				_, err = js.Publish(t.Context(), fmt.Sprintf("%s.%d", name, n%3), []byte("0123"))
				require.NoError(t, err)
			}

			over, err := c.CountOverLimits(t.Context(), name, test.limits)
			require.NoError(t, err)
			assert.Equal(t, test.approximate, over.Approximate)
			if !test.approximate {
				assert.Equal(t, test.want, over.Messages)
			}

			_, err = c.UpdateStream(t.Context(), name, entities.StreamUpdateRequest{
				MaxMsgs: test.limits.MaxMsgs, MaxBytes: test.limits.MaxBytes, MaxAge: test.limits.MaxAge,
				MaxMsgsPerSubject: test.limits.MaxMsgsPerSubject, Discard: test.limits.Discard, Retention: test.limits.Retention,
			})
			require.NoError(t, err)
			info, err := stream.Info(t.Context())
			require.NoError(t, err)
			assert.Equal(t, over.Messages, 20-info.State.Msgs)
		})
	}
}
