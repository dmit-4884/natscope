// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"testing"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient/natstest"
)

// startTestServer returns the address of a server without JetStream, unless configure turns it on.
func startTestServer(t *testing.T, configure func(*server.Options)) string {
	t.Helper()
	return natstest.Start(t, configure).ClientURL()
}

func jetStreamServer(t *testing.T) (*server.Server, string) {
	t.Helper()
	srv := natstest.StartJetStream(t)
	return srv, srv.ClientURL()
}

func dialClient(t *testing.T, url string) *Client {
	t.Helper()
	c, err := NewDialer().Dial(t.Context(), &entities.SavedConnection{URLs: []string{url}})
	require.NoError(t, err)
	t.Cleanup(c.Close)
	client, ok := c.(*Client)
	require.True(t, ok)
	return client
}
