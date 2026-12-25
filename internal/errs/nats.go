// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package errs

import (
	"errors"
	"fmt"
	"strings"
)

// Connection-level domain sentinels from the [services/nats] pool; SDK
// sentinels they shadow never escape that package.
var (
	// ErrNATSConnectionClosed connection closed when a call asked for it (pool
	// stopped, or SDK ConnectionClosed/Draining).
	ErrNATSConnectionClosed = errors.New("nats: connection closed")

	// ErrNATSConnectionFailed nats.Connect failed to dial the configured URLs (no
	// SDK sentinel covers this).
	ErrNATSConnectionFailed = errors.New("nats: failed to connect to server")

	// ErrNATSTimeout operation deadline elapsed; wraps nats.ErrTimeout and
	// context.DeadlineExceeded.
	ErrNATSTimeout = errors.New("nats: operation timed out")

	// ErrNATSPermissionViolation server rejected op
	ErrNATSPermissionViolation = errors.New("nats: permissions violation")

	// ErrNATSAuthorizationViolation server rejected the connection credentials.
	ErrNATSAuthorizationViolation = errors.New("nats: authorization violation")
)

// JetStream domain errors wrapping jetstream.Err* at the [services/nats]
// boundary so transport never imports the SDK.
var (
	ErrStreamNotFound      = errors.New("nats: stream not found")
	ErrStreamNameInUse     = errors.New("nats: stream name already in use")
	ErrConsumerNotFound    = errors.New("nats: consumer not found")
	ErrConsumerExists      = errors.New("nats: consumer already exists")
	ErrJetStreamNotEnabled = errors.New("nats: jetstream not enabled")
	ErrBucketNotFound      = errors.New("nats: bucket not found")
	ErrBucketExists        = errors.New("nats: bucket already exists")
	ErrKeyNotFound         = errors.New("nats: key not found")
	ErrNoKeysFound         = errors.New("nats: no keys found")
	ErrObjectNotFound      = errors.New("nats: object not found")
	ErrNoObjectsFound      = errors.New("nats: no objects found")
	ErrObjectAlreadyExists = errors.New("nats: object already exists")
	ErrMsgNotFound         = errors.New("nats: message not found")
	// ErrMsgDeleteDenied single-message delete on a deny_delete stream; never
	// succeeds, maps to FailedPrecondition.
	ErrMsgDeleteDenied = errors.New("nats: message deletion is disabled on this stream (deny_delete)")
	// ErrStreamPurgeDenied a purge on a deny_purge or sealed stream.
	ErrStreamPurgeDenied = errors.New("nats: stream purge is disabled on this stream (deny_purge)")
)

// ErrWorkQueueConsumerNotAllowed ephemeral AckNone consumers auto-ack on
// delivery, draining a WorkQueue stream; only direct GetMsg is safe there.
var ErrWorkQueueConsumerNotAllowed = errors.New("nats: cannot create read consumer on WorkQueue retention stream (would consume messages)")

// ErrLiveConnectionLost the NATS connection behind a live session was closed or replaced.
var ErrLiveConnectionLost = errors.New("nats: live connection was closed or replaced")

// ErrLiveTooMany the browser holds as many live calls as it may; one more would leave its pages without a connection.
var ErrLiveTooMany = errors.New("live: other tabs of this browser hold every live view it may have")

// ErrLiveTakenOver another tab of the browser took the place of this live call.
var ErrLiveTakenOver = errors.New("live: another tab of this browser went live instead")

// ErrNATSNoResponders a core NATS request found no subscriber on its subject;
// the server reports it at once instead of letting the request time out.
var ErrNATSNoResponders = errors.New("nats: no responders available for request")

// ErrKeyChanged a write named a revision of a key that is not its current one any more.
var ErrKeyChanged = errors.New("nats: the key changed")

// ConfigChangedError refuses an edit of a stream, consumer or bucket that started from an older configuration.
type ConfigChangedError struct {
	// Fields are the NATS names of the settings with another value now.
	Fields []string
}

// Error implements the error interface.
func (e *ConfigChangedError) Error() string {
	return "the configuration was changed since you opened it: " + strings.Join(e.Fields, ", ")
}

// MappingChangedError refuses a message that was encoded for another mapping than the subject has now.
type MappingChangedError struct {
	Subject string
	// MessageType is the type the subject is mapped to now; empty for none.
	MessageType string
}

// Error implements the error interface.
func (e *MappingChangedError) Error() string {
	if e.MessageType == "" {
		return fmt.Sprintf("the mapping of %s was changed meanwhile: it has none now", e.Subject)
	}
	return fmt.Sprintf("the mapping of %s was changed meanwhile: check the message against %s and send it again", e.Subject, e.MessageType)
}

// ErrNATSInvalidArgument is a client-side rejection of a NATS request.
var ErrNATSInvalidArgument = errors.New("nats: invalid argument")

// ErrNotAKVOrObjectBucket the stream behind a bucket operation is not a KV or Object store.
var ErrNotAKVOrObjectBucket = errors.New("nats: stream is not a valid KV/Object bucket")

// ErrObjectBucketCapacityExceeded a PutObject would exceed the bucket's max_bytes.
var ErrObjectBucketCapacityExceeded = errors.New("nats: object write would exceed the bucket's max_bytes")

// ErrObjectChanged an upload was to replace a version of the object that is not the stored one any more.
var ErrObjectChanged = errors.New("nats: the object changed")

// ErrObjectUploadIDTaken the bucket holds content under the id an upload was to have.
var ErrObjectUploadIDTaken = errors.New("nats: the bucket has an upload with this id")

// ErrObjectUploadRunning an upload of the object did not end while another one waited for it.
var ErrObjectUploadRunning = errors.New("nats: another upload of this object is still running")

// ErrObjectTooLargeToRetrieve an object exceeds the GetObject size cap.
var ErrObjectTooLargeToRetrieve = errors.New("nats: object exceeds the maximum size retrievable via GetObject")

// ErrObjectDamaged the stored content of an object is not what its metadata describes.
var ErrObjectDamaged = errors.New("nats: the content of the object does not match its size or digest")

// ErrObjectLinkToBucket GetObject was called on a link to a whole bucket.
var ErrObjectLinkToBucket = errors.New("nats: object is a link to a bucket, not a single object")

// ErrFeatureUnsupported the connected server's JetStream API level is below
// the minimum a requested feature needs; see [FeatureUnsupportedError].
var ErrFeatureUnsupported = errors.New("nats: feature not supported by the connected server")

// FeatureUnsupportedError names the rejected feature, the NATS release that
// introduced it and the connected server version.
type FeatureUnsupportedError struct {
	Feature       string
	MinVersion    string
	ServerVersion string
	// Target is the JetStream API prefix of another domain or account, whose server version is not known.
	Target string
}

// Error implements the error interface.
func (e *FeatureUnsupportedError) Error() string {
	server := "connected server version unknown"
	switch {
	case e.Target != "":
		server = "the JetStream at " + e.Target + " is older"
	case e.ServerVersion != "":
		server = "connected server v" + e.ServerVersion
	}
	return fmt.Sprintf("%s requires NATS %s+ (%s)", e.Feature, e.MinVersion, server)
}

// Is reports whether target is ErrFeatureUnsupported.
func (e *FeatureUnsupportedError) Is(target error) bool {
	return target == ErrFeatureUnsupported
}

// Operations a NATS permissions violation can name.
const (
	PermissionOperationPublish   = "publish"
	PermissionOperationSubscribe = "subscribe"
)

// NATSConnectionError says which servers could not be connected to and why.
type NATSConnectionError struct {
	Servers string
	Reason  string
	Cause   error
}

// Error implements the error interface.
func (e *NATSConnectionError) Error() string {
	return fmt.Sprintf("cannot connect to NATS at %s: %s", e.Servers, e.Reason)
}

// Is reports whether target is ErrNATSConnectionFailed.
func (e *NATSConnectionError) Is(target error) bool {
	return target == ErrNATSConnectionFailed
}

// Unwrap returns the reported error.
func (e *NATSConnectionError) Unwrap() error {
	return e.Cause
}

// NATSPermissionError is a permissions violation for one operation on one subject.
type NATSPermissionError struct {
	Operation string
	Subject   string
	Cause     error
}

// Error implements the error interface.
func (e *NATSPermissionError) Error() string {
	return fmt.Sprintf("no permission to %s to %q", e.Operation, e.Subject)
}

// Is reports whether target is ErrNATSPermissionViolation.
func (e *NATSPermissionError) Is(target error) bool {
	return target == ErrNATSPermissionViolation
}

// Unwrap returns the reported error.
func (e *NATSPermissionError) Unwrap() error {
	return e.Cause
}

// NATSValidationError is the domain form of a client-side NATS validation failure.
type NATSValidationError struct {
	Description string
	Cause       error
}

// Error implements the error interface.
func (e *NATSValidationError) Error() string {
	if e == nil || e.Description == "" {
		return ErrNATSInvalidArgument.Error()
	}
	return e.Description
}

// Is reports whether target is ErrNATSInvalidArgument.
func (e *NATSValidationError) Is(target error) bool {
	return target == ErrNATSInvalidArgument
}

// Unwrap returns the originating error.
func (e *NATSValidationError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Cause
}

// NATSAPIError is the [services/nats] domain form of a structured JetStream
// API error, kept so transport never imports the SDK.
type NATSAPIError struct {
	// Code is the NATS-server HTTP-style status code (RFC 9110 subset).
	Code int
	// ErrorCode is the numeric err_code emitted by the JetStream server.
	ErrorCode uint16
	// Description is the human-readable cause from the server.
	Description string
}

// Error implements the error interface.
func (e *NATSAPIError) Error() string {
	if e == nil || e.Description == "" {
		return "nats jetstream api error"
	}
	return e.Description
}

// JetStream err_code values of a stream or consumer whose server is down or has no quorum.
const (
	jsErrStreamOffline         = 10118
	jsErrConsumerOffline       = 10119
	jsErrStreamOfflineReason   = 10194
	jsErrConsumerOfflineReason = 10195
)

// Offline reports whether the server refused the call because the stream or consumer is offline.
func (e *NATSAPIError) Offline() bool {
	if e == nil {
		return false
	}
	switch e.ErrorCode {
	case jsErrStreamOffline, jsErrConsumerOffline, jsErrStreamOfflineReason, jsErrConsumerOfflineReason:
		return true
	default:
		return false
	}
}

// IsOffline reports whether err is a JetStream refusal for a stream or consumer that is offline.
func IsOffline(err error) bool {
	apiErr, ok := errors.AsType[*NATSAPIError](err)
	return ok && apiErr.Offline()
}
