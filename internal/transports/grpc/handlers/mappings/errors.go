// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mappings

import (
	"context"
	"errors"

	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/transports/errstatus"

	"google.golang.org/grpc/codes"
)

// StatusErrorConvert maps mapping-domain errors to gRPC status; unrecognized
// errors fall through to errstatus.Convert.
func (h *Handler) StatusErrorConvert(ctx context.Context, err error) error {
	switch {
	case errors.Is(err, errs.ErrMappingNotFound):
		return errstatus.New(codes.NotFound, "mapping not found", "MAPPING_NOT_FOUND")
	case errors.Is(err, errs.ErrMappingPatternAlreadyInUse):
		return errstatus.New(codes.AlreadyExists, "pattern already mapped", "MAPPING_PATTERN_ALREADY_IN_USE")
	case errors.Is(err, errs.ErrMappingSourceIDRequired):
		return errstatus.New(codes.InvalidArgument, "source_id is required", "MAPPING_SOURCE_ID_REQUIRED")
	case errors.Is(err, errs.ErrMappingPatternRequired):
		return errstatus.New(codes.InvalidArgument, "pattern is required", "MAPPING_PATTERN_REQUIRED")
	case errors.Is(err, errs.ErrMappingMessageTypeRequired):
		return errstatus.New(codes.InvalidArgument, "message_type is required", "MAPPING_MESSAGE_TYPE_REQUIRED")
	case errors.Is(err, errs.ErrMappingDuplicateInBatch):
		return errstatus.New(codes.InvalidArgument, "duplicate mapping in batch", "MAPPING_DUPLICATE_IN_BATCH")
	}
	return errstatus.Convert(ctx, err)
}
