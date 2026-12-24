// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"net"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/nats-io/nats.go"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	corectx "github.com/altessa-s/go-atlas-core/context"
)

// maxTestConnectionTimeout caps a single TestConnection call regardless of ctx, connect timeout or URL count.
const maxTestConnectionTimeout = 30 * time.Second

// TestConnection tests a NATS connection without saving or pooling it. Every server URL is diagnosed and connected to on
// its own, as the client may land on any of them. The first URL that connects describes the connection, otherwise the
// one that got furthest explains the failure. The call is bounded by maxTestConnectionTimeout and closes every dialed
// socket once ctx is done.
func (d *Dialer) TestConnection(
	ctx context.Context,
	in *entities.TestConnectionRequest,
) (*entities.TestConnectionResult, error) {
	connectTimeout := testConnectTimeout(in.ConnectTimeout)

	natsOpts, badStep, err := buildTestOptions(in, connectTimeout)
	if err != nil {
		diag := newDiagnosis(connectTimeout)
		diag.add(badStep, entities.CheckStatusFailed, err.Error(), "Fix this setting of the connection.", time.Now())
		return &entities.TestConnectionResult{Error: err.Error(), Checks: diag.result()}, nil
	}

	ctx, cancel := corectx.WithMaxTimeout(ctx, maxTestConnectionTimeout)
	defer cancel()

	cd := newCtxDialer(ctx, connectTimeout)
	stop := context.AfterFunc(ctx, cd.closeAll)
	defer stop()
	natsOpts = append(natsOpts, nats.SetCustomDialer(cd), nats.SkipHostLookup(), nats.IgnoreDiscoveredServers())

	tests := make([]serverTest, len(in.URLs))
	var wg sync.WaitGroup
	for i, url := range in.URLs {
		wg.Go(func() { tests[i] = testServer(ctx, url, in, natsOpts, connectTimeout) })
	}
	wg.Wait()

	return summarize(tests), nil
}

// serverTest is the test of one server URL.
type serverTest struct {
	url    string
	diag   *diagnosis
	result *entities.TestConnectionResult
}

func testServer(
	ctx context.Context,
	url string,
	in *entities.TestConnectionRequest,
	opts []nats.Option,
	connectTimeout time.Duration,
) serverTest {
	test := serverTest{url: natsutil.MaskURL(url), result: &entities.TestConnectionResult{}}
	if spent(ctx) {
		test.diag = newDiagnosis(connectTimeout)
		test.diag.outOfTime = true
	} else {
		test.diag = diagnoseNetwork(ctx, url, in.TLS, connectTimeout)
	}
	if test.diag.reached || test.diag.slow {
		denials := newDenialWatch()
		if conn := test.diag.connect(ctx, url, append(slices.Clone(opts), nats.ErrorHandler(denials.record)), in.Auth); conn != nil {
			test.diag.connectedDespiteSlowness()
			finishConnected(ctx, test.result, conn, test.diag, in, denials)
			return test
		}
	}
	test.result.Error = test.diag.failure()
	test.result.Checks = test.diag.result()
	return test
}

// summarize picks the test that speaks for the connection and lists what every server answered.
func summarize(tests []serverTest) *entities.TestConnectionResult {
	best := tests[0]
	servers := make([]entities.ServerTestResult, len(tests))
	for i, test := range tests {
		servers[i] = entities.ServerTestResult{
			URL:         test.url,
			Success:     test.result.Success,
			Error:       test.result.Error,
			ServerID:    test.result.ServerID,
			ServerName:  test.result.ServerName,
			ClusterName: test.result.ClusterName,
		}
		if best.result.Success {
			continue
		}
		if test.result.Success || test.diag.progress() > best.diag.progress() {
			best = test
		}
	}

	result := best.result
	if !result.Success && len(tests) > 1 {
		result.Error = best.url + ": " + result.Error
	}
	result.Servers = servers
	return result
}

// testConnectTimeout is the connect timeout of a test, the default when unset or not positive.
func testConnectTimeout(timeout *time.Duration) time.Duration {
	if timeout == nil || *timeout <= 0 {
		return defaultConnectTimeout
	}
	return *timeout
}

// finishConnected fills the result from a connection that succeeded, checks JetStream and closes the connection.
func finishConnected(
	ctx context.Context,
	result *entities.TestConnectionResult,
	conn *nats.Conn,
	diag *diagnosis,
	in *entities.TestConnectionRequest,
	denials *denialWatch,
) {
	defer conn.Close()
	result.Success = true
	result.ConnectedURL = natsutil.MaskURL(conn.ConnectedUrl())
	result.ServerVersion = conn.ConnectedServerVersion()
	result.ServerName = conn.ConnectedServerName()
	result.ServerID = conn.ConnectedServerId()
	result.ClusterName = conn.ConnectedClusterName()
	result.MaxPayload = conn.MaxPayload()
	result.DiscoveredServers = diag.discovered(in.URLs)

	rttStart := time.Now()
	if flushErr := conn.Flush(); flushErr == nil {
		result.RTTMs = time.Since(rttStart).Milliseconds()
	}

	result.JetstreamEnabled = jetStreamCheck(ctx, diag, conn, in.Connection, denials)
	result.Checks = diag.result()
}

// sanitizeTestError removes raw bytes echoed from the dialed endpoint from the error text.
func sanitizeTestError(err error) string {
	msg := err.Error()
	if strings.HasPrefix(msg, "malformed HTTP") {
		return "unexpected response from server: not a valid NATS or WebSocket endpoint"
	}
	return serverText(natsutil.MaskURL(msg))
}

// ctxDialer is a nats.CustomDialer that refuses dials once ctx is done and tracks sockets for closeAll.
type ctxDialer struct {
	ctx    context.Context
	dialer net.Dialer

	mu     sync.Mutex
	closed bool
	conns  []net.Conn
}

func newCtxDialer(ctx context.Context, timeout time.Duration) *ctxDialer {
	return &ctxDialer{ctx: ctx, dialer: net.Dialer{Timeout: timeout}}
}

// Dial implements nats.CustomDialer.
func (d *ctxDialer) Dial(network, address string) (net.Conn, error) {
	if err := d.ctx.Err(); err != nil {
		return nil, err
	}

	conn, err := d.dialer.DialContext(d.ctx, network, address)
	if err != nil {
		return nil, err
	}

	d.mu.Lock()
	if d.closed {
		d.mu.Unlock()
		_ = conn.Close()
		return nil, d.ctx.Err()
	}
	d.conns = append(d.conns, conn)
	d.mu.Unlock()

	return conn, nil
}

// closeAll closes every dialed socket and blocks further dials.
func (d *ctxDialer) closeAll() {
	d.mu.Lock()
	d.closed = true
	conns := d.conns
	d.conns = nil
	d.mu.Unlock()

	for _, c := range conns {
		_ = c.Close()
	}
}
