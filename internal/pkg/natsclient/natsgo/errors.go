// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsurl"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// permissionViolationSubstr matches NATS async permission errors that arrive as
// plain strings without a sentinel.
const permissionViolationSubstr = "permissions violation"

// invalidResetDescription replaces the SDK's bare "invalid reset" for a
// consumer reset the server refuses.
const invalidResetDescription = "consumer reset refused: a consumer can only be reset to a sequence when its deliver policy is " +
	"all, by_start_sequence or by_start_time, and never to a sequence before its start sequence or start time"

// jsErrCodeMessageTTLDisabled is the server's "per-message TTL is disabled" error, which nats.go has no constant for.
const jsErrCodeMessageTTLDisabled jetstream.ErrorCode = 10166

// jsErrCodeMessageTooLarge is the server's refusal of a message over the limit of the stream, without a constant either.
const jsErrCodeMessageTooLarge jetstream.ErrorCode = 10054

// isAPIErrorCode reports whether err carries a JetStream API error with the given code.
func isAPIErrorCode(err error, code jetstream.ErrorCode) bool {
	jsErr, ok := errors.AsType[jetstream.JetStreamError](err)
	return ok && jsErr.APIError() != nil && jsErr.APIError().ErrorCode == code
}

// noAnswer reports a JetStream request on an existing stream that found no responder as a timeout.
func noAnswer(err error) error {
	if !errors.Is(err, nats.ErrNoResponders) && !errors.Is(err, jetstream.ErrNoStreamResponse) {
		return err
	}
	return fmt.Errorf("%w: JetStream did not answer, try again: %w", errs.ErrNATSTimeout, err)
}

// natsSentinelMap maps NATS/JetStream SDK sentinels → domain errs sentinels,
// matched via errors.Is. The first match wins, so the sentinels of a bucket come
// before those of the stream behind it, which the SDK reports along with them.
var natsSentinelMap = []struct {
	src, dst error
}{
	// Connection-level
	{nats.ErrConnectionClosed, errs.ErrNATSConnectionClosed},
	{nats.ErrConnectionDraining, errs.ErrNATSConnectionClosed},
	{nats.ErrDisconnected, errs.ErrNATSConnectionClosed},
	{jetstream.ErrServerShutdown, errs.ErrNATSConnectionClosed},
	// The client holds back no more of what is sent while the link is lost.
	{nats.ErrReconnectBufExceeded, errs.ErrNATSConnectionClosed},
	{nats.ErrTimeout, errs.ErrNATSTimeout},
	{jetstream.ErrAsyncPublishTimeout, errs.ErrNATSTimeout},
	{nats.ErrAuthorization, errs.ErrNATSAuthorizationViolation},
	{nats.ErrAuthExpired, errs.ErrNATSAuthorizationViolation},
	{nats.ErrAuthRevoked, errs.ErrNATSAuthorizationViolation},
	{nats.ErrAccountAuthExpired, errs.ErrNATSAuthorizationViolation},
	{nats.ErrPermissionViolation, errs.ErrNATSPermissionViolation},

	// JetStream entities
	{jetstream.ErrBadBucket, errs.ErrNotAKVOrObjectBucket},
	{jetstream.ErrBucketNotFound, errs.ErrBucketNotFound},
	{jetstream.ErrBucketExists, errs.ErrBucketExists},
	{jetstream.ErrStreamNotFound, errs.ErrStreamNotFound},
	{jetstream.ErrStreamNameAlreadyInUse, errs.ErrStreamNameInUse},
	{jetstream.ErrConsumerNotFound, errs.ErrConsumerNotFound},
	{jetstream.ErrConsumerExists, errs.ErrConsumerExists},
	{jetstream.ErrConsumerNameAlreadyInUse, errs.ErrConsumerExists},
	{jetstream.ErrJetStreamNotEnabled, errs.ErrJetStreamNotEnabled},
	{jetstream.ErrJetStreamNotEnabledForAccount, errs.ErrJetStreamNotEnabled},
	{nats.ErrNoResponders, errs.ErrJetStreamNotEnabled},
	{jetstream.ErrKeyRevisionMismatch, errs.ErrKeyChanged},
	{jetstream.ErrKeyNotFound, errs.ErrKeyNotFound},
	{jetstream.ErrKeyDeleted, errs.ErrKeyNotFound},
	{jetstream.ErrNoKeysFound, errs.ErrNoKeysFound},
	{jetstream.ErrObjectNotFound, errs.ErrObjectNotFound},
	{jetstream.ErrNoObjectsFound, errs.ErrNoObjectsFound},
	{jetstream.ErrDigestMismatch, errs.ErrObjectDamaged},
	{jetstream.ErrObjectAlreadyExists, errs.ErrObjectAlreadyExists},
	{jetstream.ErrMsgNotFound, errs.ErrMsgNotFound},
}

var natsValidationSentinels = []error{
	jetstream.ErrInvalidStreamName,
	jetstream.ErrStreamNameRequired,
	jetstream.ErrInvalidConsumerName,
	jetstream.ErrInvalidSubject,
	jetstream.ErrInvalidBucketName,
	jetstream.ErrInvalidKey,
	jetstream.ErrInvalidStoreName,
	jetstream.ErrNameRequired,
	jetstream.ErrBucketRequired,
	jetstream.ErrKeyValueConfigRequired,
	jetstream.ErrObjectConfigRequired,
	jetstream.ErrHistoryTooLarge,
	nats.ErrBadSubject,
	nats.ErrMaxPayload,
}

// wrapErr is the single place translating NATS/JetStream SDK errors into
// domain errs sentinels; transport never sees SDK error types.
func wrapErr(err error) error {
	if err == nil {
		return nil
	}

	// Idempotency: already a domain sentinel means a deeper call wrapped it —
	// don't double-wrap.
	for _, m := range natsSentinelMap {
		if errors.Is(err, m.dst) {
			return err
		}
	}
	if valErr, ok := errors.AsType[*errs.NATSValidationError](err); ok && valErr != nil {
		return err
	}

	if v, ok := parsePermissionViolation(err); ok {
		return v.asError(err)
	}

	for _, m := range natsSentinelMap {
		if errors.Is(err, m.src) {
			// Preserve original chain for debug logs; callers use errors.Is for the
			// sentinel.
			return errors.Join(m.dst, err)
		}
	}

	for _, src := range natsValidationSentinels {
		if errors.Is(err, src) {
			return &errs.NATSValidationError{Description: err.Error(), Cause: err}
		}
	}

	if errors.Is(err, jetstream.ErrConsumerInvalidReset) {
		return &errs.NATSValidationError{Description: invalidResetDescription, Cause: err}
	}

	if coreerrs.IsContextDeadlineExceeded(err) {
		return errors.Join(errs.ErrNATSTimeout, err)
	}

	// The SDK passes on the socket error of a write that found the connection broken; a dial has its own sentinel.
	if opErr, ok := errors.AsType[*net.OpError](err); ok && opErr != nil && !errors.Is(err, errs.ErrNATSConnectionFailed) {
		return errors.Join(errs.ErrNATSConnectionClosed, err)
	}

	// JetStream APIError → *errs.NATSAPIError so transport can errors.As without
	// importing the SDK.
	if jsErr, ok := errors.AsType[jetstream.JetStreamError](err); ok {
		if api := jsErr.APIError(); api != nil {
			return &errs.NATSAPIError{
				Code:        api.Code,
				ErrorCode:   uint16(api.ErrorCode),
				Description: api.Description,
			}
		}
	}

	if strings.Contains(strings.ToLower(err.Error()), permissionViolationSubstr) {
		return errors.Join(errs.ErrNATSPermissionViolation, err)
	}

	return err
}

// isTimeout reports whether err is a network, context or NATS timeout.
func isTimeout(err error) bool {
	if coreerrs.IsContextDeadlineExceeded(err) || errors.Is(err, nats.ErrTimeout) || errors.Is(err, jetstream.ErrAsyncPublishTimeout) {
		return true
	}
	netErr, ok := errors.AsType[net.Error](err)
	return ok && netErr.Timeout()
}

// until is the earlier of now plus timeout and ctx's deadline.
func until(ctx context.Context, timeout time.Duration) time.Time {
	deadline := time.Now().Add(timeout)
	if ctxDeadline, ok := ctx.Deadline(); ok && ctxDeadline.Before(deadline) {
		return ctxDeadline
	}
	return deadline
}

// sanitizeTestError removes raw bytes echoed from the dialed endpoint from the error text.
func sanitizeTestError(err error) string {
	msg := err.Error()
	if strings.HasPrefix(msg, "malformed HTTP") {
		return "unexpected response from server: not a valid NATS or WebSocket endpoint"
	}
	return serverText(natsurl.MaskURL(msg))
}
