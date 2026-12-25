// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package nats

import (
	"context"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"

	connectionsstorage "github.com/dmit-4884/natscope/internal/storages/connections"
)

type fakeClient struct {
	natsclient.Client
	connected atomic.Bool
}

func (f *fakeClient) IsConnected() bool { return f.connected.Load() }

type fakeDialer struct {
	natsclient.Dialer
	client *fakeClient
}

func (d *fakeDialer) Dial(context.Context, *entities.SavedConnection) (natsclient.Client, error) {
	return d.client, nil
}

type fakeStore struct {
	connectionsstorage.Storage
	saved entities.SavedConnection
}

func (s fakeStore) Get(context.Context, string) (*entities.SavedConnection, error) {
	return &s.saved, nil
}

func TestLinkDown_FollowsThePooledConnection(t *testing.T) {
	t.Parallel()

	client := &fakeClient{}
	client.connected.Store(true)
	svc := New(&fakeDialer{client: client}, fakeStore{})

	assert.False(t, svc.LinkDown("conn"), "a connection that is not pooled is not reported")

	_, err := svc.pool.Client(t.Context(), "conn")
	require.NoError(t, err)
	assert.False(t, svc.LinkDown("conn"))

	client.connected.Store(false)
	assert.True(t, svc.LinkDown("conn"))
}

func TestClient_IsNotDialedWithoutItsLostSecrets(t *testing.T) {
	t.Parallel()
	svc := New(&fakeDialer{client: &fakeClient{}}, fakeStore{saved: entities.SavedConnection{SecretsMissing: true}})

	_, err := svc.pool.Client(t.Context(), "conn")
	require.ErrorIs(t, err, errs.ErrConnectionSecretsMissing)
}
