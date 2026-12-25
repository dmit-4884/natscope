// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package connections

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/errs"

	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// TestStatusErrorConvert exercises both the domain mapping and the grpchelpers fallback so delegation regressions are caught.
func TestStatusErrorConvert(t *testing.T) {
	t.Parallel()
	h := &Handler{}
	ctx := t.Context()

	tests := []struct {
		name       string
		err        error
		wantCode   codes.Code
		wantReason string
	}{
		// Handler-private mappings
		{"SavedConnectionNotFound", errs.ErrSavedConnectionNotFound, codes.NotFound, "CONNECTION_NOT_FOUND"},
		{"ConnectionNameAlreadyInUse", errs.ErrConnectionNameAlreadyInUse, codes.AlreadyExists, "CONNECTION_NAME_ALREADY_IN_USE"},

		// Fallback to common helpers (NATS / generic)
		{"NATSConnectionClosed_viaFallback", errs.ErrNATSConnectionClosed, codes.Unavailable, "NATS_CONNECTION_CLOSED"},
		{"InvalidListCursor_viaFallback", errs.ErrInvalidListCursor, codes.InvalidArgument, "INVALID_LIST_CURSOR"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			result := h.StatusErrorConvert(ctx, tt.err)
			require.Error(t, result)
			st, ok := status.FromError(result)
			require.True(t, ok)
			assert.Equal(t, tt.wantCode, st.Code())

			require.NotEmpty(t, st.Details())
			info, ok := st.Details()[0].(*errdetails.ErrorInfo)
			require.True(t, ok)
			assert.Equal(t, tt.wantReason, info.Reason)
		})
	}
}
