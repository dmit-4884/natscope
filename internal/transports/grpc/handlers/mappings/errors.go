// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mappings

import (
	"context"
	"errors"

	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/transports/grpc/helpers"

	"google.golang.org/grpc/codes"
)

// StatusErrorConvert maps mapping-domain errors to gRPC status; unrecognized
// errors fall through to grpchelpers.StatusErrorConvert.
func (h *Handler) StatusErrorConvert(ctx context.Context, err error) error {
	switch {
	case errors.Is(err, errs.ErrMappingNotFound):
		return grpchelpers.NewStatus(codes.NotFound, "mapping not found", "MAPPING_NOT_FOUND")
	case errors.Is(err, errs.ErrMappingPatternAlreadyInUse):
		return grpchelpers.NewStatus(codes.AlreadyExists, "pattern already mapped", "MAPPING_PATTERN_ALREADY_IN_USE")
	case errors.Is(err, errs.ErrMappingSourceIDRequired):
		return grpchelpers.NewStatus(codes.InvalidArgument, "source_id is required", "MAPPING_SOURCE_ID_REQUIRED")
	case errors.Is(err, errs.ErrMappingPatternRequired):
		return grpchelpers.NewStatus(codes.InvalidArgument, "pattern is required", "MAPPING_PATTERN_REQUIRED")
	case errors.Is(err, errs.ErrMappingMessageTypeRequired):
		return grpchelpers.NewStatus(codes.InvalidArgument, "message_type is required", "MAPPING_MESSAGE_TYPE_REQUIRED")
	case errors.Is(err, errs.ErrMappingDuplicateInBatch):
		return grpchelpers.NewStatus(codes.InvalidArgument, "duplicate mapping in batch", "MAPPING_DUPLICATE_IN_BATCH")
	}
	return grpchelpers.StatusErrorConvert(ctx, err)
}
