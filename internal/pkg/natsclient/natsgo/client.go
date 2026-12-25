// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"log/slog"
	"runtime"
	"sync"
	"sync/atomic"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/pkg/keylock"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"

	"golang.org/x/sync/singleflight"
)

const (
	defaultTimeout         = 30 * time.Second
	defaultMessageLimit    = 50
	defaultMaxMessageLimit = 500

	// Server's ephemeral-consumer idle TTL; reused as the post-CreateConsumer
	// async-error wait so a permissions violation isn't missed.
	ephemeralConsumerInactiveThreshold = 30 * time.Second

	// kvOperationTimeout caps single KV reads/list ops as a safety net against an
	// unresponsive server.
	kvOperationTimeout = 3 * time.Second

	// pingTimeout is how long a healthy server may take to answer a ping.
	pingTimeout = 3 * time.Second

	// browseAsyncErrorWait is head-room after a fetch timeout for the async handler
	// to surface an out-of-band failure (permissions) before reporting timeout.
	browseAsyncErrorWait = 10 * time.Second

	// Bounds clamping the auto-derived 2×NumCPU parallel-GetMsg concurrency.
	fetchConcurrencyMin = 8
	fetchConcurrencyMax = 32
)

// ioBoundConcurrencyRatio is workers-per-CPU for I/O-bound jobs.
const ioBoundConcurrencyRatio = 2

// optimalFetchConcurrency returns the parallelism for parallel GetMsg fetches.
func optimalFetchConcurrency() int {
	n := runtime.NumCPU() * ioBoundConcurrencyRatio
	if n < fetchConcurrencyMin {
		return fetchConcurrencyMin
	}
	if n > fetchConcurrencyMax {
		return fetchConcurrencyMax
	}
	return n
}

// Client is a single live NATS connection wrapping both the legacy and new
// JetStream APIs. It implements natsclient.Client; every method returns errors
// already translated to internal/errs domain sentinels via wrapErr (JetStream
// paths through the watched decorator, other paths explicitly).
type Client struct {
	id        string
	conn      *nats.Conn
	jetStream jetstream.JetStream
	url       string
	api       string

	// permWatch correlates out-of-band async errors (e.g. permissions
	// violations) with in-flight requests so they fail fast instead of
	// blocking until their deadline.
	permWatch *permissionWatcher

	// logger is the structured logger with client context.
	logger *slog.Logger

	defaultTimeout time.Duration

	// objectLocks serializes the uploads of an object, configLocks the calls that read the configuration of a stream or
	// consumer and write it back changed.
	objectLocks keylock.Table
	configLocks keylock.Table

	// listedNames holds the names of the KV keys listed last.
	listedNames keptKVNames

	// overviews coalesces concurrent consumers overview listings.
	overviews singleflight.Group

	// ownConsumers holds an ownConsumer for every short-lived consumer this client reads a stream through, by its name.
	ownConsumers sync.Map

	// remoteLevel is the API level of the JetStream behind api, once an AccountInfo has reported it; levelRefused
	// records that the server refused the AccountInfo, so it is not asked again.
	levelMu      sync.Mutex
	remoteLevel  *int32
	levelRefused bool

	// link is the connection state the connection's handlers report.
	link atomic.Int32
	// closing tells an end natscope wanted from a broken connection.
	closing atomic.Bool
}

// Connection states a Client keeps in link; linkUnknown until the first handler or the dial reports one.
const (
	linkUnknown int32 = iota
	linkUp
	linkDown
	linkClosed
)

var _ natsclient.Client = (*Client)(nil)

// URL returns the NATS server URL the client dialed.
func (c *Client) URL() string { return c.url }

// IsConnected reports whether the underlying connection is currently up.
func (c *Client) IsConnected() bool {
	if state := c.link.Load(); state != linkUnknown {
		return state == linkUp
	}
	return c.conn.IsConnected()
}

// IsReconnecting reports whether the client is mid-reconnect.
func (c *Client) IsReconnecting() bool {
	if state := c.link.Load(); state != linkUnknown {
		return state == linkDown
	}
	return c.conn.IsReconnecting()
}

// Status returns the connection status as a string.
func (c *Client) Status() string {
	switch c.link.Load() {
	case linkUp:
		return nats.CONNECTED.String()
	case linkDown:
		return nats.RECONNECTING.String()
	case linkClosed:
		return nats.CLOSED.String()
	default:
		return c.conn.Status().String()
	}
}

// Close closes the underlying connection; idempotent.
func (c *Client) Close() {
	c.closing.Store(true)
	c.conn.Close()
}

// logEnd logs that the connection went away, as a warning unless natscope closed it.
func (c *Client) logEnd(msg string, args ...any) {
	log := c.logger.Warn
	if c.closing.Load() {
		log = c.logger.Debug
	}
	log(msg, args...)
}

// ping waits for the server to answer, no longer than pingTimeout.
func (c *Client) ping() (time.Duration, error) {
	start := time.Now()
	if err := c.conn.FlushTimeout(pingTimeout); err != nil {
		return 0, wrapErr(err)
	}
	return time.Since(start), nil
}
