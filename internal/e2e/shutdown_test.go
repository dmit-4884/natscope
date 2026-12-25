// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"context"
	"net"
	"os"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/pkg/appconfig"

	connectionspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/connections"
	livepb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/live"
	sourcespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/proto/v1/sources"
	protopb "github.com/dmit-4884/natscope/proto/gen/types/proto"
)

// TestGracefulShutdown_ClosesOpenLiveStream checks that Stop ends an open Live stream promptly.
func TestGracefulShutdown_ClosesOpenLiveStream(t *testing.T) {
	env := setupE2E(t)
	ctx := t.Context()

	createResp, err := env.connections.CreateConnection(ctx, connect.NewRequest(&connectionspb.CreateConnectionRequest{
		Name: "shutdown-conn", Urls: []string{env.natsURL},
	}))
	require.NoError(t, err)
	connID := createResp.Msg.GetConnection().GetId()

	subCtx, subCancel := context.WithTimeout(ctx, 20*time.Second)
	defer subCancel()

	stream, err := env.live.Subscribe(subCtx, connect.NewRequest(&livepb.SubscribeRequest{
		ConnectionId: connID,
		Source:       &livepb.SubscribeRequest_Subjects{Subjects: &livepb.LiveSubjectsSource{Subjects: []string{"shutdown.>"}}},
	}))
	require.NoError(t, err)

	streamEnded := make(chan struct{})
	go func() {
		defer close(streamEnded)
		for stream.Receive() { //nolint:revive // drain only
		}
	}()

	// Wait for the first server flush so Stop hits an open stream.
	require.Eventually(t, func() bool {
		select {
		case <-streamEnded:
			return false
		default:
			return true
		}
	}, 2*time.Second, 50*time.Millisecond)

	stopCtx, stopCancel := context.WithTimeout(ctx, 5*time.Second)
	defer stopCancel()

	start := time.Now()
	err = env.app.Stop(stopCtx)
	elapsed := time.Since(start)

	require.NoError(t, err, "Stop must succeed with an open Live stream")
	assert.Less(t, elapsed, 3*time.Second, "Stop must cancel the stream's context instead of waiting out the shutdown timeout")

	select {
	case <-streamEnded:
	case <-time.After(3 * time.Second):
		t.Fatal("Live stream never observed shutdown")
	}
}

// TestGracefulShutdown_CallsOffAGitLoad stops natscope while a Git server keeps it waiting: everything closes in time, and one
// file holds the workspace, as the backup instructions say.
func TestGracefulShutdown_CallsOffAGitLoad(t *testing.T) {
	silent, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = silent.Close() })
	asked := make(chan net.Conn, 8)
	go func() {
		for {
			conn, err := silent.Accept()
			if err != nil {
				return
			}
			asked <- conn
		}
	}()
	dir := t.TempDir()
	env := setupE2EWith(t, func(cfg *appconfig.Config) {
		cfg.Storage.Local.DataDir = dir
		cfg.Secrets = &appconfig.SecretsConfig{Backend: appconfig.SecretsBackendFile}
	})
	created, err := env.sources.CreateSource(t.Context(), connect.NewRequest(&sourcespb.CreateSourceRequest{
		Name: "silent", SourceType: protopb.SourceType_SOURCE_TYPE_GIT, Repository: new("http://" + silent.Addr().String() + "/x.git"),
	}))
	require.NoError(t, err)
	answered := make(chan struct{})
	go func() {
		defer close(answered)
		_, _ = env.sources.SelectRef(t.Context(), connect.NewRequest(&sourcespb.SelectRefRequest{
			SourceId: created.Msg.GetSource().GetId(), Ref: "refs/heads/main",
		}))
	}()
	conn := <-asked
	defer conn.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	started := time.Now()
	require.NoError(t, env.app.Stop(ctx))

	assert.Less(t, time.Since(started), 5*time.Second)
	<-answered
	var names []string
	files, err := os.ReadDir(dir)
	require.NoError(t, err)
	for _, file := range files {
		names = append(names, file.Name())
	}
	assert.ElementsMatch(t, []string{"natscope.db", "vault.key"}, names)
}
