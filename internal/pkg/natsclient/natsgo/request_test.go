// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func TestRequest_ARefusedReplyInboxIsReportedEveryTime(t *testing.T) {
	t.Parallel()
	url := startTestServer(t, func(o *server.Options) {
		o.JetStream, o.StoreDir = true, t.TempDir()
		o.Users = []*server.User{{
			Username: "app", Password: "pw",
			Permissions: &server.Permissions{
				Publish:   &server.SubjectPermission{Allow: []string{">"}},
				Subscribe: &server.SubjectPermission{Allow: []string{">"}, Deny: []string{"_INBOX.>"}},
			},
		}}
	})
	conn, err := NewDialer().Dial(t.Context(), &entities.SavedConnection{
		URLs: []string{url},
		Auth: &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: new("app"), Password: new("pw")},
	})
	require.NoError(t, err)
	t.Cleanup(conn.Close)
	c, ok := conn.(*Client)
	require.True(t, ok)

	for i := range 3 {
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
		start := time.Now()
		_, reqErr := c.Request(ctx, "svc.echo", []byte("hi"), nil)
		cancel()

		permErr, isPerm := errors.AsType[*errs.NATSPermissionError](reqErr)
		require.True(t, isPerm, "request %d: %v", i, reqErr)
		assert.Equal(t, "_INBOX.>", permErr.Subject)
		assert.Less(t, time.Since(start), 2*time.Second, "request %d waits out its timeout", i)
	}

	_, err = c.ListStreams(t.Context())
	permErr, isPerm := errors.AsType[*errs.NATSPermissionError](err)
	require.True(t, isPerm, "%v", err)
	assert.Equal(t, errs.PermissionOperationSubscribe, permErr.Operation)
	assert.Equal(t, "_INBOX.>", permErr.Subject, "the missing permission, not the connection's random reply subject")
}

func TestRequest_WaitsForTheServiceBehindAStream(t *testing.T) {
	t.Parallel()
	_, url := jetStreamServer(t)
	c := dialClient(t, url)
	_, err := c.CreateStream(t.Context(), entities.StreamCreateRequest{Name: "EVENTS", Subjects: []string{"events.>"}})
	require.NoError(t, err)
	service, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(service.Close)
	_, err = service.Subscribe("events.ask", func(m *nats.Msg) {
		stored, subErr := service.SubscribeSync(m.Reply)
		if subErr == nil {
			// The receipt of the stream, unless it came before the subscription.
			_, _ = stored.NextMsg(200 * time.Millisecond)
		}
		_ = m.Respond([]byte("I am the service"))
	})
	require.NoError(t, err)
	require.NoError(t, service.Flush())
	request := func(subject string, timeout time.Duration) (*entities.Reply, error) {
		ctx, cancel := context.WithTimeout(t.Context(), timeout)
		defer cancel()
		return c.Request(ctx, subject, []byte("hi"), nil)
	}

	reply, err := request("events.ask", 3*time.Second)
	require.NoError(t, err)
	assert.Equal(t, "I am the service", string(reply.Data))
	assert.Equal(t, "EVENTS", reply.StoredIn)
	assert.False(t, reply.IsReceipt)

	reply, err = request("events.nobody", 300*time.Millisecond)
	require.NoError(t, err)
	assert.Equal(t, "EVENTS", reply.StoredIn)
	assert.True(t, reply.IsReceipt)

	_, err = request("svc.nobody", 3*time.Second)
	require.ErrorIs(t, err, errs.ErrNATSNoResponders)
}

func TestRequest_EndsWithTheConnection(t *testing.T) {
	t.Parallel()
	server, url := jetStreamServer(t)
	c := dialClient(t, url)
	service, err := nats.Connect(url)
	require.NoError(t, err)
	t.Cleanup(service.Close)
	_, err = service.SubscribeSync("svc.never")
	require.NoError(t, err)
	require.NoError(t, service.Flush())

	time.AfterFunc(200*time.Millisecond, server.Shutdown)
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	start := time.Now()
	_, err = c.Request(ctx, "svc.never", nil, nil)
	require.ErrorIs(t, err, errs.ErrNATSConnectionClosed)
	assert.Less(t, time.Since(start), 5*time.Second)
}
