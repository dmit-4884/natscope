// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package natstest runs NATS servers inside a test.
package natstest

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nats-io/nats-server/v2/server"
	"github.com/stretchr/testify/require"
)

const (
	startTimeout = 10 * time.Second
	confMode     = 0o600
)

// Start runs a server on a free port of this machine until the test ends. configure, if not nil, changes its options.
func Start(tb testing.TB, configure func(*server.Options)) *server.Server {
	tb.Helper()
	opts := &server.Options{Host: "127.0.0.1", Port: server.RANDOM_PORT}
	if configure != nil {
		configure(opts)
	}
	return run(tb, opts)
}

// StartJetStream runs a server with JetStream, which keeps its streams in a directory of the test.
func StartJetStream(tb testing.TB) *server.Server {
	tb.Helper()
	return Start(tb, func(opts *server.Options) { opts.JetStream, opts.StoreDir = true, tb.TempDir() })
}

// StartConf runs a server with the text of a configuration file.
func StartConf(tb testing.TB, conf string) *server.Server {
	tb.Helper()
	path := filepath.Join(tb.TempDir(), "nats.conf")
	require.NoError(tb, os.WriteFile(path, []byte(conf), confMode))
	opts, err := server.ProcessConfigFile(path)
	require.NoError(tb, err)
	return run(tb, opts)
}

func run(tb testing.TB, opts *server.Options) *server.Server {
	tb.Helper()
	opts.NoLog, opts.NoSigs = true, true
	srv, err := server.NewServer(opts)
	require.NoError(tb, err)
	go srv.Start()
	require.True(tb, srv.ReadyForConnections(startTimeout), "the NATS server is not ready")
	tb.Cleanup(srv.Shutdown)
	return srv
}
