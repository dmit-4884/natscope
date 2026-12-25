// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package grpchelpers translates application errors (sentinels in errs,
// SDK-free) into gRPC/Connect status; per-handler converters delegate here for
// cross-cutting errors.
package grpchelpers

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"strings"
	"syscall"

	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"

	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	slogx "github.com/altessa-s/go-slogx"
)

// errorMapping holds the gRPC status fields for one logical error case.
type errorMapping struct {
	code   codes.Code
	msg    string
	reason string
}

const (
	diskFullMessage    = "no space left on the disk with the data directory, the change was not saved"
	planChangedMessage = "the workspace changed since the preview: look at the new one and import again"
)

// commonDomainErrors maps shared domain sentinels (2+ handlers) to gRPC status;
// the cross-cutting fallback for per-handler converters.
var commonDomainErrors = []struct {
	src error
	out errorMapping
}{
	// Cross-cutting (every list/CRUD endpoint).
	{errs.ErrInvalidRequest, errorMapping{codes.InvalidArgument, "invalid request", "INVALID_REQUEST"}},
	{errs.ErrNotFound, errorMapping{codes.NotFound, "not found", "NOT_FOUND"}},
	{errs.ErrDuplicateEntity, errorMapping{codes.AlreadyExists, "entity already exists", "DUPLICATE_ENTITY"}},
	{errs.ErrInvalidListCursor, errorMapping{codes.InvalidArgument, "invalid list cursor", "INVALID_LIST_CURSOR"}},
	{sqlitedb.ErrInterrupted, errorMapping{codes.Canceled, "canceled", "CANCELED"}},
	{sqlitedb.ErrFull, errorMapping{codes.ResourceExhausted, diskFullMessage, "DISK_FULL"}},
	{syscall.ENOSPC, errorMapping{codes.ResourceExhausted, diskFullMessage, "DISK_FULL"}},
	{sqlitedb.ErrGone, errorMapping{
		codes.DataLoss,
		"nothing can be saved: natscope.db was deleted or replaced while natscope runs. Put the file back, or restart natscope to begin anew",
		"DATABASE_GONE",
	}},
	{sqlitedb.ErrDamaged, errorMapping{codes.DataLoss, "the database file is damaged, restore natscope.db from a backup", "DATABASE_DAMAGED"}},
	{errs.ErrUnauthorized, errorMapping{codes.Unauthenticated, "unauthorized", "UNAUTHORIZED"}},
	{errs.ErrPermissionDenied, errorMapping{codes.PermissionDenied, "permission denied", "PERMISSION_DENIED"}},
	{secrets.ErrUnavailable, errorMapping{codes.FailedPrecondition, "the OS keychain is not accessible, unlock it and try again", "KEYCHAIN_UNAVAILABLE"}},
	{errs.ErrSavedConnectionNotFound, errorMapping{codes.NotFound, "connection not found", "CONNECTION_NOT_FOUND"}},
	{errs.ErrConnectionSecretsMissing, errorMapping{
		codes.FailedPrecondition, "the credentials of this connection are not in the secret vault any more, enter them again", "CONNECTION_SECRETS_MISSING",
	}},
	{errs.ErrConnectionReadOnly, errorMapping{codes.FailedPrecondition, "connection is read-only", "CONNECTION_READ_ONLY"}},
	{errs.ErrCliContextsHostDisabled, errorMapping{
		codes.FailedPrecondition, "this host's nats CLI contexts are off while other machines may reach Natscope", "CLI_CONTEXTS_HOST_DISABLED",
	}},

	// NATS — common (not copied into 8+ converters); SDK sentinels translated to
	// these in services/nats so the transport stays SDK-agnostic.
	{errs.ErrNATSAuthorizationViolation, errorMapping{codes.Unauthenticated, "nats authorization violation", "NATS_AUTHORIZATION_VIOLATION"}},
	{errs.ErrNATSConnectionClosed, errorMapping{codes.Unavailable, "nats connection closed", "NATS_CONNECTION_CLOSED"}},
	{errs.ErrNATSConnectionFailed, errorMapping{codes.Unavailable, "nats server unavailable", "NATS_CONNECTION_FAILED"}},
	{errs.ErrNATSTimeout, errorMapping{codes.DeadlineExceeded, "nats operation timed out", "NATS_TIMEOUT"}},
	{errs.ErrNATSNoResponders, errorMapping{codes.Unavailable, "no responders for the request subject", "NATS_NO_RESPONDERS"}},
	{errs.ErrNATSPermissionViolation, errorMapping{codes.PermissionDenied, "nats permissions violation", "NATS_PERMISSION_VIOLATION"}},
	{errs.ErrNATSInvalidArgument, errorMapping{codes.InvalidArgument, "nats: invalid argument", "NATS_INVALID_ARGUMENT"}},
	{errs.ErrStreamNotFound, errorMapping{codes.NotFound, "stream not found", "NATS_STREAM_NOT_FOUND"}},
	{errs.ErrStreamNameInUse, errorMapping{codes.AlreadyExists, "stream name already in use", "NATS_STREAM_NAME_IN_USE"}},
	{errs.ErrConsumerNotFound, errorMapping{codes.NotFound, "consumer not found", "NATS_CONSUMER_NOT_FOUND"}},
	{errs.ErrConsumerExists, errorMapping{codes.AlreadyExists, "a consumer with this name already exists", "NATS_CONSUMER_EXISTS"}},
	{errs.ErrJetStreamNotEnabled, errorMapping{codes.FailedPrecondition, "jetstream not enabled", "NATS_JETSTREAM_NOT_ENABLED"}},
	{errs.ErrBucketNotFound, errorMapping{codes.NotFound, "bucket not found", "NATS_BUCKET_NOT_FOUND"}},
	{errs.ErrBucketExists, errorMapping{codes.AlreadyExists, "bucket already exists", "NATS_BUCKET_EXISTS"}},
	{errs.ErrKeyNotFound, errorMapping{codes.NotFound, "key not found", "NATS_KEY_NOT_FOUND"}},
	{errs.ErrKeyChanged, errorMapping{codes.Aborted, "the key was changed since you loaded it, look at the new value first", "NATS_KEY_CHANGED"}},
	{errs.ErrObjectChanged, errorMapping{
		codes.Aborted, "the object was replaced or deleted since you looked at it, nothing was uploaded", "NATS_OBJECT_CHANGED",
	}},
	{errs.ErrNoKeysFound, errorMapping{codes.NotFound, "no keys found", "NATS_NO_KEYS"}},
	{errs.ErrObjectNotFound, errorMapping{codes.NotFound, "object not found", "NATS_OBJECT_NOT_FOUND"}},
	{errs.ErrNoObjectsFound, errorMapping{codes.NotFound, "no objects found", "NATS_NO_OBJECTS"}},
	{errs.ErrObjectAlreadyExists, errorMapping{codes.AlreadyExists, "object already exists", "NATS_OBJECT_EXISTS"}},
	{errs.ErrMsgNotFound, errorMapping{codes.NotFound, "message not found", "NATS_MSG_NOT_FOUND"}},
	{errs.ErrMsgDeleteDenied, errorMapping{codes.FailedPrecondition, "message deletion disabled on stream", "NATS_MSG_DELETE_DENIED"}},
	{errs.ErrStreamPurgeDenied, errorMapping{codes.FailedPrecondition, "stream purge disabled on stream", "NATS_STREAM_PURGE_DENIED"}},
	{errs.ErrWorkQueueConsumerNotAllowed, errorMapping{
		codes.FailedPrecondition,
		"cannot create read consumer on WorkQueue stream",
		"NATS_WORKQUEUE_CONSUMER_NOT_ALLOWED",
	}},

	// Git repositories of proto sources.
	{errs.ErrGitRepositoryNotFound, errorMapping{codes.NotFound, errs.ErrGitRepositoryNotFound.Error(), "GIT_REPOSITORY_NOT_FOUND"}},
	{errs.ErrGitAccessDenied, errorMapping{codes.FailedPrecondition, errs.ErrGitAccessDenied.Error(), "GIT_ACCESS_DENIED"}},
	{errs.ErrGitRepositoryEmpty, errorMapping{codes.FailedPrecondition, errs.ErrGitRepositoryEmpty.Error(), "GIT_REPOSITORY_EMPTY"}},
	{errs.ErrGitUnreachable, errorMapping{codes.Unavailable, errs.ErrGitUnreachable.Error(), "GIT_UNREACHABLE"}},

	// Proto codec/registry — shared by codec, registry, publish, live.
	{errs.ErrNoProtoSources, errorMapping{codes.FailedPrecondition, "no proto sources configured", "NO_PROTO_SOURCES"}},
	{errs.ErrProtoMessageNotFound, errorMapping{codes.NotFound, "proto message not found", "PROTO_MESSAGE_NOT_FOUND"}},
	{errs.ErrProtoTypeNotFound, errorMapping{codes.NotFound, "proto type not found", "PROTO_TYPE_NOT_FOUND"}},
	{errs.ErrSchemaConflict, errorMapping{codes.FailedPrecondition, "schema conflict", "SCHEMA_CONFLICT"}},

	// Workspace import/export.
	{errs.ErrWorkspacePlanChanged, errorMapping{codes.Aborted, planChangedMessage, "WORKSPACE_PLAN_CHANGED"}},
	{errs.ErrWorkspaceUnknownSection, errorMapping{codes.InvalidArgument, "unknown workspace section key", "WORKSPACE_UNKNOWN_SECTION"}},

	// KV/Object store.
	{errs.ErrNotAKVOrObjectBucket, errorMapping{
		codes.FailedPrecondition, "stream is not a valid KV/Object bucket", "NATS_BUCKET_TYPE_MISMATCH",
	}},
	{errs.ErrObjectBucketCapacityExceeded, errorMapping{
		codes.ResourceExhausted, "object write would exceed bucket max_bytes", "NATS_OBJECT_BUCKET_CAPACITY_EXCEEDED",
	}},
	{errs.ErrObjectUploadIDTaken, errorMapping{
		codes.AlreadyExists,
		"the bucket already holds an upload with this id, so nothing was stored: check whether the object is there, or upload it under a new id",
		"NATS_OBJECT_UPLOAD_ID_TAKEN",
	}},
	{errs.ErrObjectUploadRunning, errorMapping{
		codes.FailedPrecondition,
		"another upload of this object is still running: wait until it ends or cancel it, then try again",
		"NATS_OBJECT_UPLOAD_RUNNING",
	}},
	{errs.ErrObjectTooLargeToRetrieve, errorMapping{
		codes.ResourceExhausted, "object exceeds maximum retrievable size", "NATS_OBJECT_TOO_LARGE",
	}},
	{errs.ErrObjectDamaged, errorMapping{
		codes.DataLoss, "the object is damaged: its content does not match its size or digest", "NATS_OBJECT_DAMAGED",
	}},
	{errs.ErrObjectLinkToBucket, errorMapping{codes.FailedPrecondition, "object is a link to a bucket", "NATS_OBJECT_LINK_TO_BUCKET"}},

	// Proto snapshot resolution.
	{errs.ErrMappingSourceNotFound, errorMapping{codes.NotFound, "proto source not found", "MAPPING_SOURCE_NOT_FOUND"}},
	{errs.ErrMappingSourceDisabled, errorMapping{codes.FailedPrecondition, "proto source disabled", "MAPPING_SOURCE_DISABLED"}},
	{errs.ErrMappingSelectionMissing, errorMapping{codes.FailedPrecondition, "no version selected for source", "MAPPING_SELECTION_MISSING"}},
	{errs.ErrMappingDescriptorMissing, errorMapping{codes.FailedPrecondition, "no compiled schema for source", "MAPPING_DESCRIPTOR_MISSING"}},

	// Live.
	{errs.ErrLiveConnectionLost, errorMapping{codes.Unavailable, "live connection was closed or replaced", "LIVE_CONNECTION_LOST"}},
	{errs.ErrLiveTooMany, errorMapping{codes.ResourceExhausted, "other tabs of this browser hold every live view it may have", "LIVE_TOO_MANY"}},
	{errs.ErrLiveTakenOver, errorMapping{codes.Aborted, "another tab of this browser went live instead", "LIVE_TAKEN_OVER"}},
}

// StatusErrorConvert maps cross-cutting errors (common+NATS domain sentinels,
// structured NATS API errors, context cancel/deadline) to gRPC status.
func StatusErrorConvert(_ context.Context, err error) error {
	if err == nil {
		return nil
	}

	if reqErr, ok := errors.AsType[*errs.InvalidRequestError](err); ok && reqErr != nil {
		return NewStatus(codes.InvalidArgument, reqErr.Reason, "INVALID_REQUEST")
	}
	if valErr, ok := errors.AsType[*errs.NATSValidationError](err); ok && valErr != nil {
		return NewStatus(codes.InvalidArgument, valErr.Error(), "NATS_INVALID_ARGUMENT")
	}
	if encErr, ok := errors.AsType[*errs.ProtoEncodeError](err); ok && encErr != nil {
		return NewStatus(codes.InvalidArgument, encErr.Error(), "PROTO_ENCODE_FAILED")
	}
	if featErr, ok := errors.AsType[*errs.FeatureUnsupportedError](err); ok && featErr != nil {
		return NewStatus(codes.FailedPrecondition, featErr.Error(), "NATS_FEATURE_UNSUPPORTED")
	}
	if connErr, ok := errors.AsType[*errs.NATSConnectionError](err); ok && connErr != nil && !errors.Is(err, errs.ErrNATSAuthorizationViolation) {
		return NewStatus(codes.Unavailable, connErr.Error(), "NATS_CONNECTION_FAILED")
	}
	if permErr, ok := errors.AsType[*errs.NATSPermissionError](err); ok && permErr != nil {
		return statusFromPermissionError(permErr)
	}
	if changedErr, ok := errors.AsType[*errs.ConfigChangedError](err); ok && changedErr != nil {
		return statusFromConfigChangedError(changedErr)
	}
	if mappingErr, ok := errors.AsType[*errs.MappingChangedError](err); ok && mappingErr != nil {
		return NewStatus(codes.Aborted, mappingErr.Error(), "MAPPING_CHANGED")
	}

	// Per-handler errors are matched upstream; here we handle only the common set.
	for _, m := range commonDomainErrors {
		if !errors.Is(err, m.src) {
			continue
		}
		out := m.out
		if schemaErr, ok := errors.AsType[*errs.SchemaError](err); ok && schemaErr != nil {
			out.msg = schemaErr.Description
		}
		return statusFromMapping(out)
	}

	// Structured JetStream API error: services/nats wraps it into
	// *errs.NATSAPIError to keep this SDK-agnostic.
	if apiErr, ok := errors.AsType[*errs.NATSAPIError](err); ok && apiErr != nil {
		return statusFromAPIError(apiErr)
	}

	// Context cancel/deadline: matched here for a stable reason code.
	if coreerrs.IsContextDeadlineExceeded(err) {
		return statusFromMapping(errorMapping{codes.DeadlineExceeded, "deadline exceeded", "DEADLINE_EXCEEDED"})
	}
	if coreerrs.IsContextCanceled(err) {
		return statusFromMapping(errorMapping{codes.Canceled, "canceled", "CANCELED"})
	}

	// Unmapped error: the full chain may carry internal detail (operation
	// chains, file paths), so log it server-side and return a static message.
	slog.Default().With(slogx.Module("transport:grpc")).Error("unmapped internal error", slogx.Error(err))

	return statusFromMapping(errorMapping{codes.Internal, "internal error", "INTERNAL"})
}

// statusFromPermissionError names the refused operation and subject in the ErrorInfo metadata for the UI.
func statusFromPermissionError(permErr *errs.NATSPermissionError) error {
	st := status.New(codes.PermissionDenied, permErr.Error())
	info := &errdetails.ErrorInfo{
		Reason:   "NATS_PERMISSION_VIOLATION",
		Metadata: map[string]string{"operation": permErr.Operation, "subject": permErr.Subject},
	}
	if updated, withErr := st.WithDetails(info); withErr == nil {
		return updated.Err()
	}
	return st.Err()
}

// statusFromConfigChangedError names the changed settings in the ErrorInfo metadata for the UI.
func statusFromConfigChangedError(changedErr *errs.ConfigChangedError) error {
	st := status.New(codes.Aborted, changedErr.Error())
	info := &errdetails.ErrorInfo{Reason: "CONFIG_CHANGED", Metadata: map[string]string{"fields": strings.Join(changedErr.Fields, ",")}}
	if updated, withErr := st.WithDetails(info); withErr == nil {
		return updated.Err()
	}
	return st.Err()
}

// statusFromAPIError keeps the server Description as the message and exposes
// err_code via ErrorInfo metadata for the UI.
func statusFromAPIError(api *errs.NATSAPIError) error {
	msg := api.Description
	if msg == "" {
		msg = "nats jetstream api error"
	}

	st := status.New(apiErrorGRPCCode(api), msg)
	info := &errdetails.ErrorInfo{
		Reason: "NATS_API_ERROR",
		Domain: "nats.jetstream",
		Metadata: map[string]string{
			"err_code":  strconv.FormatUint(uint64(api.ErrorCode), 10),
			"http_code": strconv.Itoa(api.Code),
		},
	}
	if updated, withErr := st.WithDetails(info); withErr == nil {
		return updated.Err()
	}
	return st.Err()
}

// HTTP-style status codes used by NATS JetStream APIError.Code (RFC 9110).
const (
	httpStatusBadRequest          = 400
	httpStatusUnauthorized        = 401
	httpStatusForbidden           = 403
	httpStatusNotFound            = 404
	httpStatusConflict            = 409
	httpStatusPreconditionFailed  = 412
	httpStatusTooManyRequests     = 429
	httpStatusInternalServerError = 500
	httpStatusServiceUnavailable  = 503
)

// JetStream API err_code values reported with a 5xx HTTP code that mean invalid input,
// an unsupported topology or exhausted capacity.
const (
	jsErrClusterNotActive           = 10006
	jsErrClusterRequired            = 10010
	jsErrConsumerCreate             = 10012
	jsErrInsufficientResources      = 10023
	jsErrMemoryResourcesExceeded    = 10028
	jsErrClusterUnsupportedFeature  = 10036
	jsErrStorageResourcesExceeded   = 10047
	jsErrStreamCreate               = 10049
	jsErrStreamInvalidConfig        = 10052
	jsErrStreamLimits               = 10053
	jsErrStreamUpdate               = 10069
	jsErrStreamReplicasNotSupported = 10074
	jsErrStreamStoreFailed          = 10077
	jsErrStreamInvalid              = 10096
)

// jsErrCodeClasses reclassifies 5xx JetStream API errors by err_code.
var jsErrCodeClasses = map[uint16]codes.Code{
	jsErrConsumerCreate:             codes.InvalidArgument,
	jsErrStreamCreate:               codes.InvalidArgument,
	jsErrStreamInvalidConfig:        codes.InvalidArgument,
	jsErrStreamLimits:               codes.InvalidArgument,
	jsErrStreamUpdate:               codes.InvalidArgument,
	jsErrStreamInvalid:              codes.InvalidArgument,
	jsErrClusterNotActive:           codes.FailedPrecondition,
	jsErrClusterRequired:            codes.FailedPrecondition,
	jsErrClusterUnsupportedFeature:  codes.FailedPrecondition,
	jsErrStreamReplicasNotSupported: codes.FailedPrecondition,
	jsErrInsufficientResources:      codes.ResourceExhausted,
	jsErrMemoryResourcesExceeded:    codes.ResourceExhausted,
	jsErrStorageResourcesExceeded:   codes.ResourceExhausted,
	jsErrStreamStoreFailed:          codes.ResourceExhausted,
}

// apiErrorGRPCCode maps a JetStream API error to a gRPC code, preferring the
// err_code class over a 5xx HTTP code.
func apiErrorGRPCCode(api *errs.NATSAPIError) codes.Code {
	if api.Offline() {
		return codes.Unavailable
	}
	if api.Code >= httpStatusInternalServerError {
		if c, ok := jsErrCodeClasses[api.ErrorCode]; ok {
			return c
		}
	}
	return httpToGRPCCode(api.Code)
}

// httpToGRPCCode maps NATS-server "HTTP-like" status codes (APIError.Code) to
// gRPC codes.
func httpToGRPCCode(code int) codes.Code {
	switch {
	case code == httpStatusBadRequest:
		return codes.InvalidArgument
	case code == httpStatusUnauthorized:
		return codes.Unauthenticated
	case code == httpStatusForbidden:
		return codes.PermissionDenied
	case code == httpStatusNotFound:
		return codes.NotFound
	case code == httpStatusConflict:
		return codes.AlreadyExists
	case code == httpStatusPreconditionFailed:
		return codes.FailedPrecondition
	case code == httpStatusTooManyRequests:
		return codes.ResourceExhausted
	case code == httpStatusServiceUnavailable:
		return codes.Unavailable
	case code >= httpStatusInternalServerError:
		return codes.Internal
	default:
		return codes.Unknown
	}
}

// statusFromMapping builds a gRPC status with an ErrorInfo Reason from a
// mapping entry.
func statusFromMapping(m errorMapping) error {
	return NewStatus(m.code, m.msg, m.reason)
}

// NewStatus builds a gRPC status error carrying an ErrorInfo Reason; public so
// per-handler converters produce identically-shaped statuses.
func NewStatus(code codes.Code, msg, reason string) error {
	st := status.New(code, msg)
	if updated, err := st.WithDetails(&errdetails.ErrorInfo{Reason: reason}); err == nil {
		st = updated
	}
	return st.Err()
}

// ErrorMessage is the text StatusErrorConvert would send for err, safe to show a user or an agent.
func ErrorMessage(ctx context.Context, err error) string {
	return status.Convert(StatusErrorConvert(ctx, err)).Message()
}
