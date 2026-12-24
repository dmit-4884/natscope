// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"io"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// stallProxy forwards a TCP port; stalled, it keeps the links open and passes nothing on, like a hung server or a
// network path that was cut.
type stallProxy struct {
	url  string
	gate sync.RWMutex
}

type gatedWriter struct {
	io.Writer
	gate *sync.RWMutex
}

func (w gatedWriter) Write(p []byte) (int, error) {
	w.gate.RLock()
	defer w.gate.RUnlock()
	return w.Writer.Write(p)
}

func newStallProxy(t *testing.T, upstream string) *stallProxy {
	t.Helper()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = lis.Close() })
	p := &stallProxy{url: "nats://" + lis.Addr().String()}
	go func() {
		for {
			client, err := lis.Accept()
			if err != nil {
				return
			}
			srv, err := net.Dial("tcp", upstream)
			if err != nil {
				_ = client.Close()
				return
			}
			go func() { _, _ = io.Copy(gatedWriter{srv, &p.gate}, client); _ = srv.Close() }()
			go func() { _, _ = io.Copy(gatedWriter{client, &p.gate}, srv); _ = client.Close() }()
		}
	}()
	return p
}

func TestClient_SilentServerIsNotTakenForAHealthyOne(t *testing.T) {
	t.Parallel()
	proxy := newStallProxy(t, strings.TrimPrefix(startTestServer(t, nil), "nats://"))
	client, err := NewDialer().Dial(t.Context(), &entities.SavedConnection{URLs: []string{proxy.url}})
	require.NoError(t, err)
	t.Cleanup(client.Close)

	services, err := client.MicroInfo(t.Context())
	require.NoError(t, err, "a server without services answers with an empty list")
	assert.Empty(t, services)

	proxy.gate.Lock()
	start := time.Now()
	health, err := client.Health(t.Context())
	require.NoError(t, err)
	assert.Equal(t, "not_responding", health.Status)
	assert.Less(t, time.Since(start), 5*time.Second)
	_, err = client.MicroInfo(t.Context())
	require.ErrorIs(t, err, errs.ErrNATSTimeout, "silence is not an empty list")
	proxy.gate.Unlock()

	require.Eventually(t, func() bool {
		health, err := client.Health(t.Context())
		return err == nil && health.Status == "connected"
	}, 10*time.Second, 100*time.Millisecond)
}

func TestDialer_SaysWhyNoServerTookTheConnection(t *testing.T) {
	t.Parallel()
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	address := lis.Addr().String()
	require.NoError(t, lis.Close())

	_, err = NewDialer().Dial(t.Context(), &entities.SavedConnection{URLs: []string{address}})

	require.ErrorIs(t, err, errs.ErrNATSConnectionFailed)
	assert.EqualError(t, err, "cannot connect to NATS at "+address+": connection refused")
}
