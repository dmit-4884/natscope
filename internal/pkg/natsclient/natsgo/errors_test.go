// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"fmt"
	"net"
	"syscall"
	"testing"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/errs"
)

// TestWrapErr_SentinelMapping confirms each SDK sentinel is wrapped into the
// matching domain sentinel from errs/; transport only sees errors.Is matches.
func TestWrapErr_SentinelMapping(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		src  error
		want error
	}{
		// Connection
		{"ConnectionClosed", nats.ErrConnectionClosed, errs.ErrNATSConnectionClosed},
		{"ConnectionDraining", nats.ErrConnectionDraining, errs.ErrNATSConnectionClosed},
		{"Disconnected", nats.ErrDisconnected, errs.ErrNATSConnectionClosed},
		{"ServerShutdown", jetstream.ErrServerShutdown, errs.ErrNATSConnectionClosed},
		{"Timeout", nats.ErrTimeout, errs.ErrNATSTimeout},
		{"Authorization", nats.ErrAuthorization, errs.ErrNATSAuthorizationViolation},
		{"AuthExpired", nats.ErrAuthExpired, errs.ErrNATSAuthorizationViolation},
		{"AuthRevoked", nats.ErrAuthRevoked, errs.ErrNATSAuthorizationViolation},
		{"AccountAuthExpired", nats.ErrAccountAuthExpired, errs.ErrNATSAuthorizationViolation},
		{"PermissionViolation", nats.ErrPermissionViolation, errs.ErrNATSPermissionViolation},

		// JetStream
		{"StreamNotFound", jetstream.ErrStreamNotFound, errs.ErrStreamNotFound},
		{"StreamNameInUse", jetstream.ErrStreamNameAlreadyInUse, errs.ErrStreamNameInUse},
		{"ConsumerNotFound", jetstream.ErrConsumerNotFound, errs.ErrConsumerNotFound},
		{"ConsumerExists", jetstream.ErrConsumerExists, errs.ErrConsumerExists},
		{"ConsumerNameInUse", jetstream.ErrConsumerNameAlreadyInUse, errs.ErrConsumerExists},
		{"ConsumerExistsFromServer", &jetstream.APIError{Code: 400, ErrorCode: jetstream.JSErrCodeConsumerExists, Description: "consumer already exists"}, errs.ErrConsumerExists},
		{"JetStreamNotEnabled", jetstream.ErrJetStreamNotEnabled, errs.ErrJetStreamNotEnabled},
		{"JetStreamNotEnabledForAccount", jetstream.ErrJetStreamNotEnabledForAccount, errs.ErrJetStreamNotEnabled},
		{"NoResponders", nats.ErrNoResponders, errs.ErrJetStreamNotEnabled},
		{"BucketNotFound", jetstream.ErrBucketNotFound, errs.ErrBucketNotFound},
		{"BucketExists", jetstream.ErrBucketExists, errs.ErrBucketExists},
		{"KeyNotFound", jetstream.ErrKeyNotFound, errs.ErrKeyNotFound},
		{"KeyDeleted", jetstream.ErrKeyDeleted, errs.ErrKeyNotFound},
		{"NoKeysFound", jetstream.ErrNoKeysFound, errs.ErrNoKeysFound},
		{"ObjectNotFound", jetstream.ErrObjectNotFound, errs.ErrObjectNotFound},
		{"NoObjectsFound", jetstream.ErrNoObjectsFound, errs.ErrNoObjectsFound},
		{"ObjectAlreadyExists", jetstream.ErrObjectAlreadyExists, errs.ErrObjectAlreadyExists},
		{"MsgNotFound", jetstream.ErrMsgNotFound, errs.ErrMsgNotFound},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got := wrapErr(tt.src)
			require.Error(t, got)
			assert.ErrorIs(t, got, tt.want, "wrapped err should match domain sentinel")
			// Original SDK error stays in the chain for logs / debugging.
			assert.ErrorIs(t, got, tt.src, "original SDK err should remain in chain")
		})
	}
}

func TestWrapErr_ClientValidationMapping(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		src  error
	}{
		{"InvalidStreamName", jetstream.ErrInvalidStreamName},
		{"StreamNameRequired", jetstream.ErrStreamNameRequired},
		{"InvalidConsumerName", jetstream.ErrInvalidConsumerName},
		{"InvalidSubject", jetstream.ErrInvalidSubject},
		{"InvalidBucketName", jetstream.ErrInvalidBucketName},
		{"InvalidKey", jetstream.ErrInvalidKey},
		{"InvalidStoreName", jetstream.ErrInvalidStoreName},
		{"NameRequired", jetstream.ErrNameRequired},
		{"BucketRequired", jetstream.ErrBucketRequired},
		{"KeyValueConfigRequired", jetstream.ErrKeyValueConfigRequired},
		{"ObjectConfigRequired", jetstream.ErrObjectConfigRequired},
		{"HistoryTooLarge", jetstream.ErrHistoryTooLarge},
		{"BadSubject", nats.ErrBadSubject},
		{"MaxPayload", nats.ErrMaxPayload},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got := wrapErr(tt.src)
			require.Error(t, got)
			assert.ErrorIs(t, got, errs.ErrNATSInvalidArgument, "must map to the invalid-argument domain error")
			assert.ErrorIs(t, got, tt.src, "original SDK err should remain in chain")
		})
	}
}

func TestWrapErr_ClientValidationKeepsSDKMessage(t *testing.T) {
	t.Parallel()

	got := wrapErr(fmt.Errorf("%w: %q", jetstream.ErrInvalidStreamName, "bad name"))

	require.Error(t, got)
	assert.ErrorIs(t, got, errs.ErrNATSInvalidArgument)
	assert.Contains(t, got.Error(), `"bad name"`)
}

func TestWrapErr_ClientValidationIdempotent(t *testing.T) {
	t.Parallel()

	once := wrapErr(jetstream.ErrInvalidKey)
	twice := wrapErr(once)
	assert.Equal(t, once, twice, "wrapping a validation error again is a no-op")
}

// TestWrapErr_WrappedSentinel ensures a sentinel wrapped via fmt.Errorf still
// gets mapped — services often add context with %w.
func TestWrapErr_WrappedSentinel(t *testing.T) {
	t.Parallel()
	got := wrapErr(fmt.Errorf("get stream: %w", jetstream.ErrStreamNotFound))
	assert.ErrorIs(t, got, errs.ErrStreamNotFound)
}

// TestWrapErr_ContextDeadlineExceeded asserts the ctx-deadline path produces
// the NATS timeout sentinel: batched ops use ctx as deadline, not cancellation.
func TestWrapErr_ContextDeadlineExceeded(t *testing.T) {
	t.Parallel()
	assert.ErrorIs(t, wrapErr(context.DeadlineExceeded), errs.ErrNATSTimeout)
}

// TestWrapErr_PermissionViolationString catches the async-error case: the
// server pushes a plain string with no SDK sentinel (nats.ErrorHandler path).
func TestWrapErr_PermissionViolationString(t *testing.T) {
	t.Parallel()
	got := wrapErr(errors.New("Permissions Violation for Publish to $JS.API.CONSUMER.CREATE"))
	assert.ErrorIs(t, got, errs.ErrNATSPermissionViolation)
}

func TestWrapErr_PermissionViolationNamesOperationAndSubject(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name          string
		src           error
		wantOperation string
		wantSubject   string
	}{
		{
			name:          "publish",
			src:           fmt.Errorf("%w: %s", nats.ErrPermissionViolation, `Permissions Violation for Publish to "$SRV.INFO"`),
			wantOperation: errs.PermissionOperationPublish,
			wantSubject:   "$SRV.INFO",
		},
		{
			name:          "subscription",
			src:           errors.New(`nats: Permissions Violation for Subscription to "secret.>"`),
			wantOperation: errs.PermissionOperationSubscribe,
			wantSubject:   "secret.>",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got := wrapErr(tt.src)
			require.ErrorIs(t, got, errs.ErrNATSPermissionViolation)
			permErr, ok := errors.AsType[*errs.NATSPermissionError](got)
			require.True(t, ok, "got %T", got)
			assert.Equal(t, tt.wantOperation, permErr.Operation)
			assert.Equal(t, tt.wantSubject, permErr.Subject)
			assert.Same(t, permErr, wrapErr(got), "wrapping a typed permission error again is a no-op")
		})
	}
}

// TestWrapErr_Idempotent ensures wrapping an already-wrapped error doesn't
// stack, since services may wrap at multiple call sites.
func TestWrapErr_Idempotent(t *testing.T) {
	t.Parallel()
	once := wrapErr(jetstream.ErrStreamNotFound)
	twice := wrapErr(once)
	assert.Equal(t, once, twice, "wrapping a domain sentinel again is a no-op")
}

// TestWrapErr_Unknown asserts unrecognised errors pass through. Transport's
// outer fallback turns these into codes.Internal.
func TestWrapErr_Unknown(t *testing.T) {
	t.Parallel()
	orig := errors.New("random non-NATS error")
	assert.Equal(t, orig, wrapErr(orig))
}

// TestWrapErr_Nil verifies the noop short-circuit.
func TestWrapErr_Nil(t *testing.T) {
	t.Parallel()
	assert.NoError(t, wrapErr(nil))
}

func TestWrapErr_BrokenConnection(t *testing.T) {
	t.Parallel()
	broken := fmt.Errorf("publish: %w", &net.OpError{Op: "write", Net: "tcp", Err: syscall.EPIPE})
	assert.ErrorIs(t, wrapErr(broken), errs.ErrNATSConnectionClosed)

	dial := fmt.Errorf("%w: %w", errs.ErrNATSConnectionFailed, &net.OpError{Op: "dial", Net: "tcp", Err: syscall.ECONNREFUSED})
	assert.NotErrorIs(t, wrapErr(dial), errs.ErrNATSConnectionClosed, "a failed dial keeps its own error")
}

func TestExplainTimeout(t *testing.T) {
	t.Parallel()
	denied := errors.New(`nats: permissions violation for publish to "$KV.B.k"`)

	tests := []struct {
		name  string
		async error
		want  error
	}{
		{"nothing else happened", nil, errs.ErrNATSTimeout},
		{"a violation is the cause", denied, errs.ErrNATSPermissionViolation},
		{"another async error is not", nats.ErrConsumerNotActive, errs.ErrNATSTimeout},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			pw := newPermissionWatcher()
			pw.HandleAsyncError(tt.async)
			for _, timeout := range []error{context.DeadlineExceeded, nats.ErrTimeout, jetstream.ErrAsyncPublishTimeout} {
				assert.True(t, isTimeout(timeout))
				assert.ErrorIs(t, pw.explainTimeout(timeout, time.Minute), tt.want)
				pw.HandleAsyncError(tt.async)
			}
		})
	}
}
