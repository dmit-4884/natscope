// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package grpchelpers

import (
	"context"
	"errors"
	"fmt"
	"os"
	"syscall"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"

	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// assertGRPCError verifies err is a gRPC status with the expected code and optional ErrorInfo Reason.
func assertGRPCError(t *testing.T, err error, wantCode codes.Code, wantReason string) {
	t.Helper()
	require.Error(t, err)
	st, ok := status.FromError(err)
	require.True(t, ok, "error should be a gRPC status error")
	assert.Equal(t, wantCode, st.Code(), "unexpected gRPC status code")

	if wantReason != "" {
		details := st.Details()
		require.NotEmpty(t, details, "expected error details with reason")
		info, ok := details[0].(*errdetails.ErrorInfo)
		require.True(t, ok, "detail should be ErrorInfo")
		assert.Equal(t, wantReason, info.Reason)
	}
}

// TestStatusErrorConvert covers the cross-cutting common mapping; raw NATS SDK sentinels are tested in services/nats (already wrapped into domain sentinels by the time they reach here).
func TestStatusErrorConvert(t *testing.T) {
	t.Parallel()
	ctx := t.Context()

	tests := []struct {
		name       string
		err        error
		wantCode   codes.Code
		wantReason string
	}{
		// Common domain
		{name: "ErrInvalidRequest", err: errs.ErrInvalidRequest, wantCode: codes.InvalidArgument, wantReason: "INVALID_REQUEST"},
		{name: "ErrNotFound", err: errs.ErrNotFound, wantCode: codes.NotFound, wantReason: "NOT_FOUND"},
		{name: "ErrDuplicateEntity", err: errs.ErrDuplicateEntity, wantCode: codes.AlreadyExists, wantReason: "DUPLICATE_ENTITY"},
		{name: "ErrInvalidListCursor", err: errs.ErrInvalidListCursor, wantCode: codes.InvalidArgument, wantReason: "INVALID_LIST_CURSOR"},
		{name: "DiskFull", err: fmt.Errorf("commit: %w", sqlitedb.ErrFull), wantCode: codes.ResourceExhausted, wantReason: "DISK_FULL"},
		{
			name:     "DiskFullInAFile",
			err:      &os.PathError{Op: "write", Path: "secrets.enc", Err: syscall.ENOSPC},
			wantCode: codes.ResourceExhausted, wantReason: "DISK_FULL",
		},
		{name: "DatabaseDamaged", err: sqlitedb.ErrDamaged, wantCode: codes.DataLoss, wantReason: "DATABASE_DAMAGED"},
		{name: "DatabaseInterrupted", err: sqlitedb.ErrInterrupted, wantCode: codes.Canceled, wantReason: "CANCELED"},
		{name: "ErrGitRepositoryNotFound", err: errs.ErrGitRepositoryNotFound, wantCode: codes.NotFound, wantReason: "GIT_REPOSITORY_NOT_FOUND"},
		{name: "ErrGitAccessDenied", err: errs.ErrGitAccessDenied, wantCode: codes.FailedPrecondition, wantReason: "GIT_ACCESS_DENIED"},
		{name: "ErrGitRepositoryEmpty", err: errs.ErrGitRepositoryEmpty, wantCode: codes.FailedPrecondition, wantReason: "GIT_REPOSITORY_EMPTY"},
		{name: "ErrGitUnreachable", err: errs.ErrGitUnreachable, wantCode: codes.Unavailable, wantReason: "GIT_UNREACHABLE"},
		{name: "ErrObjectDamaged", err: errs.ErrObjectDamaged, wantCode: codes.DataLoss, wantReason: "NATS_OBJECT_DAMAGED"},
		{name: "ErrObjectUploadRunning", err: errs.ErrObjectUploadRunning, wantCode: codes.FailedPrecondition, wantReason: "NATS_OBJECT_UPLOAD_RUNNING"},
		{name: "ErrUnauthorized", err: errs.ErrUnauthorized, wantCode: codes.Unauthenticated, wantReason: "UNAUTHORIZED"},
		{name: "ErrPermissionDenied", err: errs.ErrPermissionDenied, wantCode: codes.PermissionDenied, wantReason: "PERMISSION_DENIED"},
		{name: "WrappedCommonError", err: fmt.Errorf("wrap: %w", errs.ErrNotFound), wantCode: codes.NotFound, wantReason: "NOT_FOUND"},
		{
			name:       "WrappedSavedConnectionNotFound",
			err:        fmt.Errorf("load connection config: %w", errs.ErrSavedConnectionNotFound),
			wantCode:   codes.NotFound,
			wantReason: "CONNECTION_NOT_FOUND",
		},

		{name: "ErrConnectionReadOnly", err: errs.ErrConnectionReadOnly, wantCode: codes.FailedPrecondition, wantReason: "CONNECTION_READ_ONLY"},
		{
			name:       "ErrCliContextsHostDisabled",
			err:        errs.ErrCliContextsHostDisabled,
			wantCode:   codes.FailedPrecondition,
			wantReason: "CLI_CONTEXTS_HOST_DISABLED",
		},

		// NATS connection domain (service-layer wraps SDK errs into these)
		{name: "ErrNATSConnectionClosed", err: errs.ErrNATSConnectionClosed, wantCode: codes.Unavailable, wantReason: "NATS_CONNECTION_CLOSED"},
		{name: "ErrNATSConnectionFailed", err: errs.ErrNATSConnectionFailed, wantCode: codes.Unavailable, wantReason: "NATS_CONNECTION_FAILED"},
		{
			name:       "NATSConnectionError",
			err:        &errs.NATSConnectionError{Servers: "127.0.0.1:4", Reason: "connection refused"},
			wantCode:   codes.Unavailable,
			wantReason: "NATS_CONNECTION_FAILED",
		},
		{name: "ErrNATSTimeout", err: errs.ErrNATSTimeout, wantCode: codes.DeadlineExceeded, wantReason: "NATS_TIMEOUT"},
		{name: "ErrNATSNoResponders", err: errs.ErrNATSNoResponders, wantCode: codes.Unavailable, wantReason: "NATS_NO_RESPONDERS"},
		{name: "ErrNATSPermissionViolation", err: errs.ErrNATSPermissionViolation, wantCode: codes.PermissionDenied, wantReason: "NATS_PERMISSION_VIOLATION"},
		{
			name:       "ErrNATSAuthorizationViolation",
			err:        errs.ErrNATSAuthorizationViolation,
			wantCode:   codes.Unauthenticated,
			wantReason: "NATS_AUTHORIZATION_VIOLATION",
		},
		{
			name:       "DialFailedOnAuthorization",
			err:        errors.Join(errs.ErrNATSAuthorizationViolation, fmt.Errorf("%w: %w", errs.ErrNATSConnectionFailed, errors.New("authorization violation"))),
			wantCode:   codes.Unauthenticated,
			wantReason: "NATS_AUTHORIZATION_VIOLATION",
		},

		// JetStream entities (service-layer wraps SDK errs into these)
		{name: "ErrStreamNotFound", err: errs.ErrStreamNotFound, wantCode: codes.NotFound, wantReason: "NATS_STREAM_NOT_FOUND"},
		{name: "ErrStreamNameInUse", err: errs.ErrStreamNameInUse, wantCode: codes.AlreadyExists, wantReason: "NATS_STREAM_NAME_IN_USE"},
		{name: "ErrConsumerNotFound", err: errs.ErrConsumerNotFound, wantCode: codes.NotFound, wantReason: "NATS_CONSUMER_NOT_FOUND"},
		{name: "ErrConsumerExists", err: errs.ErrConsumerExists, wantCode: codes.AlreadyExists, wantReason: "NATS_CONSUMER_EXISTS"},
		{name: "ErrJetStreamNotEnabled", err: errs.ErrJetStreamNotEnabled, wantCode: codes.FailedPrecondition, wantReason: "NATS_JETSTREAM_NOT_ENABLED"},
		{name: "ErrBucketNotFound", err: errs.ErrBucketNotFound, wantCode: codes.NotFound, wantReason: "NATS_BUCKET_NOT_FOUND"},
		{name: "ErrBucketExists", err: errs.ErrBucketExists, wantCode: codes.AlreadyExists, wantReason: "NATS_BUCKET_EXISTS"},
		{name: "ErrKeyNotFound", err: errs.ErrKeyNotFound, wantCode: codes.NotFound, wantReason: "NATS_KEY_NOT_FOUND"},
		{name: "ErrNoKeysFound", err: errs.ErrNoKeysFound, wantCode: codes.NotFound, wantReason: "NATS_NO_KEYS"},
		{name: "ErrObjectNotFound", err: errs.ErrObjectNotFound, wantCode: codes.NotFound, wantReason: "NATS_OBJECT_NOT_FOUND"},
		{name: "ErrNoObjectsFound", err: errs.ErrNoObjectsFound, wantCode: codes.NotFound, wantReason: "NATS_NO_OBJECTS"},
		{name: "ErrObjectAlreadyExists", err: errs.ErrObjectAlreadyExists, wantCode: codes.AlreadyExists, wantReason: "NATS_OBJECT_EXISTS"},
		{name: "ErrMsgNotFound", err: errs.ErrMsgNotFound, wantCode: codes.NotFound, wantReason: "NATS_MSG_NOT_FOUND"},
		{name: "ErrMsgDeleteDenied", err: errs.ErrMsgDeleteDenied, wantCode: codes.FailedPrecondition, wantReason: "NATS_MSG_DELETE_DENIED"},
		{name: "WrappedErrMsgDeleteDenied", err: fmt.Errorf("delete: %w", errs.ErrMsgDeleteDenied), wantCode: codes.FailedPrecondition, wantReason: "NATS_MSG_DELETE_DENIED"},
		{name: "ErrWorkQueueConsumerNotAllowed", err: errs.ErrWorkQueueConsumerNotAllowed, wantCode: codes.FailedPrecondition, wantReason: "NATS_WORKQUEUE_CONSUMER_NOT_ALLOWED"},
		{name: "ErrLiveNoSubscriptions", err: errs.ErrLiveNoSubscriptions, wantCode: codes.FailedPrecondition, wantReason: "LIVE_NO_SUBSCRIPTIONS"},

		// Proto codec/registry shared
		{name: "ErrNoProtoSources", err: errs.ErrNoProtoSources, wantCode: codes.FailedPrecondition, wantReason: "NO_PROTO_SOURCES"},
		{name: "ErrProtoMessageNotFound", err: errs.ErrProtoMessageNotFound, wantCode: codes.NotFound, wantReason: "PROTO_MESSAGE_NOT_FOUND"},
		{name: "ErrProtoTypeNotFound", err: errs.ErrProtoTypeNotFound, wantCode: codes.NotFound, wantReason: "PROTO_TYPE_NOT_FOUND"},
		{name: "ErrSchemaConflict", err: errs.ErrSchemaConflict, wantCode: codes.FailedPrecondition, wantReason: "SCHEMA_CONFLICT"},
		{
			name:       "WrappedProtoEncodeError",
			err:        fmt.Errorf("encode request: %w", &errs.ProtoEncodeError{Description: "Cannot convert JSON to 'o.v1.Order'"}),
			wantCode:   codes.InvalidArgument,
			wantReason: "PROTO_ENCODE_FAILED",
		},

		// Workspace import/export shared
		{name: "ErrWorkspaceInvalidFile", err: errs.ErrWorkspaceInvalidFile, wantCode: codes.InvalidArgument, wantReason: "WORKSPACE_INVALID_FILE"},
		{name: "WrappedErrWorkspaceInvalidFile", err: fmt.Errorf("import: %w", errs.ErrWorkspaceInvalidFile), wantCode: codes.InvalidArgument, wantReason: "WORKSPACE_INVALID_FILE"},
		{name: "ErrWorkspaceSectionInvalid", err: errs.ErrWorkspaceSectionInvalid, wantCode: codes.InvalidArgument, wantReason: "WORKSPACE_SECTION_INVALID"},
		{name: "WrappedErrWorkspaceSectionInvalid", err: fmt.Errorf("section %q: %w", "mappings", errs.ErrWorkspaceSectionInvalid), wantCode: codes.InvalidArgument, wantReason: "WORKSPACE_SECTION_INVALID"},
		{name: "ErrWorkspaceUnknownSection", err: errs.ErrWorkspaceUnknownSection, wantCode: codes.InvalidArgument, wantReason: "WORKSPACE_UNKNOWN_SECTION"},
		{name: "WrappedErrWorkspaceUnknownSection", err: fmt.Errorf("export: %w", errs.ErrWorkspaceUnknownSection), wantCode: codes.InvalidArgument, wantReason: "WORKSPACE_UNKNOWN_SECTION"},

		// proto snapshot resolution errors.
		{name: "ErrMappingSourceNotFound", err: errs.ErrMappingSourceNotFound, wantCode: codes.NotFound, wantReason: "MAPPING_SOURCE_NOT_FOUND"},
		{name: "ErrMappingSourceDisabled", err: errs.ErrMappingSourceDisabled, wantCode: codes.FailedPrecondition, wantReason: "MAPPING_SOURCE_DISABLED"},
		{name: "ErrMappingSelectionMissing", err: errs.ErrMappingSelectionMissing, wantCode: codes.FailedPrecondition, wantReason: "MAPPING_SELECTION_MISSING"},

		{name: "ErrNATSInvalidArgument", err: errs.ErrNATSInvalidArgument, wantCode: codes.InvalidArgument, wantReason: "NATS_INVALID_ARGUMENT"},
		{
			name:       "NATSValidationError",
			err:        &errs.NATSValidationError{Description: `nats: invalid stream name: "bad name"`},
			wantCode:   codes.InvalidArgument,
			wantReason: "NATS_INVALID_ARGUMENT",
		},
		{
			name:       "WrappedNATSValidationError",
			err:        fmt.Errorf("create stream: %w", &errs.NATSValidationError{Description: "nats: invalid key"}),
			wantCode:   codes.InvalidArgument,
			wantReason: "NATS_INVALID_ARGUMENT",
		},

		// Structured JetStream API error (domain type, not SDK)
		{name: "NATSAPIError_Conflict", err: &errs.NATSAPIError{Code: 409, ErrorCode: 10074, Description: "stream replication factor invalid"}, wantCode: codes.AlreadyExists, wantReason: "NATS_API_ERROR"},
		{name: "NATSAPIError_BadRequest", err: &errs.NATSAPIError{Code: 400, ErrorCode: 10052, Description: "config validation failed"}, wantCode: codes.InvalidArgument, wantReason: "NATS_API_ERROR"},
		{
			name:       "NATSAPIError_InvalidConfigAs500",
			err:        &errs.NATSAPIError{Code: 500, ErrorCode: 10052, Description: "roll-ups require the purge permission"},
			wantCode:   codes.InvalidArgument,
			wantReason: "NATS_API_ERROR",
		},
		{
			name:       "NATSAPIError_ReplicasAs500",
			err:        &errs.NATSAPIError{Code: 500, ErrorCode: 10074, Description: "replicas > 1 not supported in non-clustered mode"},
			wantCode:   codes.FailedPrecondition,
			wantReason: "NATS_API_ERROR",
		},
		{
			name:       "NATSAPIError_MaxBytesAs503",
			err:        &errs.NATSAPIError{Code: 503, ErrorCode: 10077, Description: "maximum bytes exceeded"},
			wantCode:   codes.ResourceExhausted,
			wantReason: "NATS_API_ERROR",
		},
		{
			name:       "NATSAPIError_StreamOffline",
			err:        &errs.NATSAPIError{Code: 500, ErrorCode: 10118, Description: "stream is offline"},
			wantCode:   codes.Unavailable,
			wantReason: "NATS_API_ERROR",
		},
		{
			name:       "NATSAPIError_StreamOfflineWithReason",
			err:        &errs.NATSAPIError{Code: 500, ErrorCode: 10194, Description: "stream is offline: no quorum"},
			wantCode:   codes.Unavailable,
			wantReason: "NATS_API_ERROR",
		},
		{
			name:       "NATSAPIError_ConsumerOffline",
			err:        &errs.NATSAPIError{Code: 500, ErrorCode: 10119, Description: "consumer is offline"},
			wantCode:   codes.Unavailable,
			wantReason: "NATS_API_ERROR",
		},
		{
			name:       "NATSAPIError_ConsumerOfflineWithReason",
			err:        &errs.NATSAPIError{Code: 500, ErrorCode: 10195, Description: "consumer is offline: no quorum"},
			wantCode:   codes.Unavailable,
			wantReason: "NATS_API_ERROR",
		},
		{
			name:       "NATSAPIError_UnclassifiedServerError",
			err:        &errs.NATSAPIError{Code: 500, ErrorCode: 10041, Description: "raft failure"},
			wantCode:   codes.Internal,
			wantReason: "NATS_API_ERROR",
		},

		// Context
		{name: "ContextDeadlineExceeded", err: context.DeadlineExceeded, wantCode: codes.DeadlineExceeded, wantReason: "DEADLINE_EXCEEDED"},
		{name: "ContextCanceled", err: context.Canceled, wantCode: codes.Canceled, wantReason: "CANCELED"},

		// Unknown errors are replaced with a static internal status so internal
		// detail never reaches clients.
		{name: "UnknownError", err: errors.New("something unknown"), wantCode: codes.Internal, wantReason: "INTERNAL"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			result := StatusErrorConvert(ctx, tt.err)
			assertGRPCError(t, result, tt.wantCode, tt.wantReason)
		})
	}
}

func TestStatusErrorConvert_Nil(t *testing.T) {
	t.Parallel()
	assert.NoError(t, StatusErrorConvert(t.Context(), nil))
}

func TestInvalidRequestErrorMessage(t *testing.T) {
	t.Parallel()
	err := fmt.Errorf("create source: %w", errs.InvalidRequest("unknown source type %q", "svn"))

	st, ok := status.FromError(StatusErrorConvert(t.Context(), err))
	require.True(t, ok)
	assert.Equal(t, codes.InvalidArgument, st.Code())
	assert.Equal(t, `unknown source type "svn"`, st.Message())
}

func TestNATSValidationErrorMessage(t *testing.T) {
	t.Parallel()

	valErr := &errs.NATSValidationError{Description: `nats: invalid stream name: "bad name"`}
	result := StatusErrorConvert(t.Context(), valErr)

	st, ok := status.FromError(result)
	require.True(t, ok)
	assert.Equal(t, codes.InvalidArgument, st.Code())
	assert.Equal(t, `nats: invalid stream name: "bad name"`, st.Message())
}

func TestFeatureUnsupportedErrorMessage(t *testing.T) {
	t.Parallel()

	featErr := fmt.Errorf("reset consumer: %w", &errs.FeatureUnsupportedError{
		Feature: "consumer reset", MinVersion: "2.14", ServerVersion: "2.12.3",
	})
	result := StatusErrorConvert(t.Context(), featErr)
	assertGRPCError(t, result, codes.FailedPrecondition, "NATS_FEATURE_UNSUPPORTED")
	st, ok := status.FromError(result)
	require.True(t, ok)
	assert.Equal(t, "consumer reset requires NATS 2.14+ (connected server v2.12.3)", st.Message())
	assert.ErrorIs(t, featErr, errs.ErrFeatureUnsupported)
}

func TestNATSPermissionErrorMessage(t *testing.T) {
	t.Parallel()

	permErr := fmt.Errorf("publish: %w", &errs.NATSPermissionError{
		Operation: errs.PermissionOperationPublish, Subject: "secret.op",
	})
	result := StatusErrorConvert(t.Context(), permErr)
	assertGRPCError(t, result, codes.PermissionDenied, "NATS_PERMISSION_VIOLATION")
	st, ok := status.FromError(result)
	require.True(t, ok)
	assert.Equal(t, `no permission to publish to "secret.op"`, st.Message())
	info, ok := st.Details()[0].(*errdetails.ErrorInfo)
	require.True(t, ok)
	assert.Equal(t, map[string]string{"operation": "publish", "subject": "secret.op"}, info.Metadata, "the UI names the missing permission")
}

func TestProtoEncodeErrorMessage(t *testing.T) {
	t.Parallel()

	encErr := &errs.ProtoEncodeError{Description: `Cannot convert JSON to 'o.v1.Order': unknown field "x"`}
	st, ok := status.FromError(StatusErrorConvert(t.Context(), encErr))
	require.True(t, ok)
	assert.Equal(t, codes.InvalidArgument, st.Code())
	assert.Equal(t, `Cannot convert JSON to 'o.v1.Order': unknown field "x"`, st.Message())
}

// TestNATSAPIErrorMetadata verifies err_code/http_code survive in the ErrorInfo metadata.
func TestNATSAPIErrorMetadata(t *testing.T) {
	t.Parallel()

	apiErr := &errs.NATSAPIError{Code: 412, ErrorCode: 10026, Description: "maximum consumers exceeded"}
	result := StatusErrorConvert(t.Context(), apiErr)

	st, ok := status.FromError(result)
	require.True(t, ok)
	assert.Equal(t, codes.FailedPrecondition, st.Code())
	assert.Equal(t, "maximum consumers exceeded", st.Message())

	require.NotEmpty(t, st.Details())
	info, ok := st.Details()[0].(*errdetails.ErrorInfo)
	require.True(t, ok)
	assert.Equal(t, "NATS_API_ERROR", info.Reason)
	assert.Equal(t, "nats.jetstream", info.Domain)
	assert.Equal(t, "10026", info.Metadata["err_code"])
	assert.Equal(t, "412", info.Metadata["http_code"])
}
