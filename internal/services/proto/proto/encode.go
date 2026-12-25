// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"fmt"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

func jsonToBinary(schema *protoutils.Schema, md protoreflect.MessageDescriptor, messageType string, data []byte) ([]byte, error) {
	msg := dynamicpb.NewMessage(md)
	if err := schema.ParseJSON(data, msg); err != nil {
		return nil, jsonConvertError(messageType, err)
	}
	out, err := protoutils.EncodeBinary(msg)
	if err != nil {
		return nil, &codecError{msg: fmt.Sprintf("Failed to encode '%s': %v", messageType, err), cause: err}
	}
	return out, nil
}

// codecError carries a user-facing message while keeping the cause for
// errors.Is checks.
type codecError struct {
	msg   string
	cause error
}

func (e *codecError) Error() string { return e.msg }

func (e *codecError) Unwrap() error { return e.cause }

// jsonConvertError describes JSON that does not fit messageType.
func jsonConvertError(messageType string, err error) error {
	return &codecError{msg: fmt.Sprintf("Cannot convert JSON to '%s': %v", messageType, err), cause: err}
}

type encoded struct {
	schema  *protoutils.Schema
	md      protoreflect.MessageDescriptor
	message []byte
	framed  []byte
}

func (s *Service) encode(ctx context.Context, req entities.CodecRequest) (*encoded, error) {
	snap, err := s.snapshotForRequest(ctx, req)
	if err != nil {
		return nil, err
	}
	md, ok := snap.Schema.Message(req.MessageType)
	if !ok {
		return nil, typeMissing(snap, req.MessageType)
	}
	message, err := jsonToBinary(snap.Schema, md, req.MessageType, req.JSON)
	if err != nil {
		return nil, err
	}
	framed, err := protoutils.Frame(message, req.Framing, md)
	if err != nil {
		return nil, &codecError{msg: fmt.Sprintf("Cannot apply the %s framing: %v", req.Framing.Kind, err), cause: err}
	}
	return &encoded{schema: snap.Schema, md: md, message: message, framed: framed}, nil
}

// Encode converts JSON data to framed protobuf binary using the resolved snapshot.
func (s *Service) Encode(ctx context.Context, req entities.CodecRequest) *entities.EncodeResult {
	out, err := s.encode(ctx, req)
	if err != nil {
		return &entities.EncodeResult{Error: err.Error()}
	}
	return &entities.EncodeResult{Data: out.framed}
}

// EncodeRaw converts JSON data to framed protobuf bytes using the resolved snapshot.
func (s *Service) EncodeRaw(ctx context.Context, req entities.CodecRequest) ([]byte, error) {
	out, err := s.encode(ctx, req)
	if err != nil {
		return nil, err
	}
	return out.framed, nil
}

// Validate validates req.Data against buf.validate rules within the resolved snapshot.
func (s *Service) Validate(ctx context.Context, req entities.CodecRequest) *entities.ValidationResult {
	snap, err := s.snapshotForRequest(ctx, req)
	if err != nil {
		return &entities.ValidationResult{Error: err.Error()}
	}
	md, ok := snap.Schema.Message(req.MessageType)
	if !ok {
		return &entities.ValidationResult{Error: typeMissing(snap, req.MessageType).Error()}
	}
	return snap.Schema.Validate(md, req.Data)
}

// ValidateJSON encodes JSON and validates the message; a failure to encode it is in the result.
func (s *Service) ValidateJSON(ctx context.Context, req entities.CodecRequest) *entities.ValidationResult {
	out, err := s.encode(ctx, req)
	if err != nil {
		return &entities.ValidationResult{Error: err.Error()}
	}
	violations := out.schema.Validate(out.md, out.message).Violations
	return &entities.ValidationResult{Valid: len(violations) == 0, Violations: violations}
}
