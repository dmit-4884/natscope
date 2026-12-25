// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
)

// requireReadable reads the 3 messages of stream S in every way there is: a page, a filtered page, a page from a time, a
// search, a count and a live view.
func requireReadable(t *testing.T, c *Client) {
	t.Helper()
	hourAgo := time.Now().Add(-time.Hour)
	for name, opts := range map[string]entities.GetMessagesOptions{
		"newest":         {},
		"oldest":         {Direction: entities.DirectionForward},
		"a subject":      {SubjectFilter: "s.a"},
		"a wildcard":     {SubjectFilter: "s.*"},
		"from a time":    {Direction: entities.DirectionForward, StartTime: &hourAgo},
		"from a number":  {Direction: entities.DirectionForward, StartSeq: 1},
		"up to a number": {StartSeq: 3},
	} {
		opts.FetchMethod = fetchMethodConsumer
		page, err := c.GetMessages(t.Context(), "S", opts)
		require.NoError(t, err, name)
		assert.Len(t, page.Messages, 3, name)
	}
	for _, filter := range []string{"", "s.a"} {
		got := scanAll(t, c, "S", entities.ScanOptions{FromSeq: 1, ToSeq: 3, SubjectFilter: filter, FetchMethod: fetchMethodConsumer})
		assert.Equal(t, []uint64{1, 2, 3}, sequences(got))
	}
	count, err := c.CountPurge(t.Context(), "S", entities.StreamPurgeRequest{Sequence: 3})
	require.NoError(t, err)
	assert.Equal(t, uint64(2), count)
	over, err := c.CountOverLimits(t.Context(), "S", entities.StreamLimits{MaxAge: new(time.Hour)})
	require.NoError(t, err)
	assert.Zero(t, over.Messages)

	for _, filter := range []string{"", "s.a"} {
		live := startFollowing(t, c, "S", entities.FollowOptions{FromSequence: 1, SubjectFilter: filter, MaxBacklog: 2}, nil)
		live.waitFor(t, 2)
		_, seqs, _ := live.state()
		assert.Equal(t, []uint64{2, 3}, seqs)
	}
}

func TestReads_NeedNoPlaceAmongALimitedNumberOfConsumers(t *testing.T) {
	t.Parallel()
	url, js, stream := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}, MaxConsumers: 1})
	publishNumbers(t, js, "s.a", 1, 3)
	_, err := stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: "app"})
	require.NoError(t, err)
	requireReadable(t, dialClient(t, url))
}

// TestReads_TakeNoPlaceFromAnApplication looks at a stream all the time while an application creates its only consumer.
func TestReads_TakeNoPlaceFromAnApplication(t *testing.T) {
	t.Parallel()
	url, js, stream := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}, MaxConsumers: 1})
	publishNumbers(t, js, "s.a", 1, 3)
	c := dialClient(t, url)
	done, stop := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
				_, err := c.GetMessages(t.Context(), "S", entities.GetMessagesOptions{SubjectFilter: "s.*", FetchMethod: fetchMethodConsumer})
				assert.NoError(t, err)
			}
		}
	}()
	defer func() {
		close(stop)
		<-done
	}()
	for range 50 {
		_, err := stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: "app"})
		require.NoError(t, err)
		require.NoError(t, stream.DeleteConsumer(t.Context(), "app"))
	}
}

// limitedAccount starts a server with an account of two consumers at most, both taken, and stream S with 3 messages.
func limitedAccount(t *testing.T) *Client {
	t.Helper()
	conf := filepath.Join(t.TempDir(), "nats.conf")
	require.NoError(t, os.WriteFile(conf, []byte(`
listen: "127.0.0.1:-1"
jetstream: {store_dir: "`+t.TempDir()+`"}
accounts: {APP: {jetstream: {max_consumers: 2}, users: [{user: app, password: pw}]}}
no_auth_user: app
`), 0o600))
	opts, err := server.ProcessConfigFile(conf)
	require.NoError(t, err)
	opts.NoLog, opts.NoSigs = true, true
	srv, err := server.NewServer(opts)
	require.NoError(t, err)
	go srv.Start()
	require.True(t, srv.ReadyForConnections(10*time.Second))
	t.Cleanup(srv.Shutdown)

	js := rawJetStream(t, srv.ClientURL())
	stream, err := js.CreateStream(t.Context(), jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	require.NoError(t, err)
	publishNumbers(t, js, "s.a", 1, 3)
	for _, name := range []string{"one", "two"} {
		_, err = stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: name})
		require.NoError(t, err)
	}
	_, err = stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: "three"})
	require.ErrorIs(t, err, jetstream.ErrMaximumConsumersLimit)
	return dialClient(t, srv.ClientURL())
}

func TestReads_GoOnWithoutAConsumerWhenTheAccountHasNoneLeft(t *testing.T) {
	t.Parallel()
	requireReadable(t, limitedAccount(t))
}

// TestReads_AUserWhoMayNotReadByNumberStillReadsThroughAConsumer reads the streams where a consumer is the second choice.
func TestReads_AUserWhoMayNotReadByNumberStillReadsThroughAConsumer(t *testing.T) {
	t.Parallel()
	c, admin := restrictedClient(t, &server.Permissions{Publish: &server.SubjectPermission{
		Allow: []string{">"}, Deny: []string{"$JS.API.DIRECT.GET.>", "$JS.API.STREAM.MSG.GET.>"},
	}})
	for name, cfg := range map[string]jetstream.StreamConfig{"INTEREST": {Retention: jetstream.InterestPolicy}, "FEW": {MaxConsumers: 3}} {
		cfg.Name, cfg.Subjects = name, []string{name + ".>"}
		stream, err := admin.CreateStream(t.Context(), cfg)
		require.NoError(t, err)
		_, err = stream.CreateConsumer(t.Context(), jetstream.ConsumerConfig{Durable: "app", AckPolicy: jetstream.AckExplicitPolicy})
		require.NoError(t, err)
		publishNumbers(t, admin, name+".a", 1, 3)

		page, err := c.GetMessages(t.Context(), name, entities.GetMessagesOptions{FetchMethod: fetchMethodConsumer})
		require.NoError(t, err, name)
		assert.Equal(t, []uint64{3, 2, 1}, browseSeqs(page), name)
		got := scanAll(t, c, name, entities.ScanOptions{FromSeq: 1, ToSeq: 3, FetchMethod: fetchMethodConsumer})
		assert.Equal(t, []uint64{1, 2, 3}, sequences(got), name)
	}
}

func TestReads_APayloadIsCutAsSoonAsItArrives(t *testing.T) {
	t.Parallel()
	url, js, _ := followServer(t, jetstream.StreamConfig{Name: "S", Subjects: []string{"s.>"}})
	for _, size := range []int{100, 101} {
		body := append([]byte(`{"a":"`), make([]byte, size-8)...)
		for i := 6; i < len(body); i++ {
			body[i] = 'x'
		}
		_, err := js.PublishMsg(t.Context(), &nats.Msg{Subject: "s.a", Data: append(body, `"}`...)})
		require.NoError(t, err)
	}
	c := dialClient(t, url)
	for _, method := range []string{fetchMethodConsumer, "direct"} {
		page, err := c.GetMessages(t.Context(), "S", entities.GetMessagesOptions{FetchMethod: method, MaxPayloadBytes: 10, CutPayloadsOver: 100})
		require.NoError(t, err)
		large, small := page.Messages[0], page.Messages[1]
		assert.Equal(t, "eyJhIjoieHh4", large.DataBase64, method)
		assert.True(t, large.Truncated, method)
		assert.Equal(t, 101, large.DataSize, method)
		assert.Equal(t, entities.ContentTypeJSON, large.ContentType, "the type of the whole payload")
		assert.False(t, small.Truncated, "%s: a payload of the limit stays whole, so it can be decoded", method)
		assert.Len(t, small.DataBase64, 136, method)

		page, err = c.GetMessages(t.Context(), "S", entities.GetMessagesOptions{FetchMethod: method})
		require.NoError(t, err)
		assert.Len(t, page.Messages[0].DataBase64, 136, "%s: no cut was asked for", method)
	}
}
