// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"fmt"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"

	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

func jsonToBinary(schema *protoschema.Schema, md protoreflect.MessageDescriptor, messageType string, data []byte) ([]byte, error) {
	msg := dynamicpb.NewMessage(md)
	if err := schema.ParseJSON(data, msg); err != nil {
		return nil, jsonConvertError(messageType, err)
	}
	out, err := protoschema.EncodeBinary(msg)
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
	schema  *protoschema.Schema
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
	framed, err := protoschema.Frame(message, req.Framing, md)
	if err != nil {
		return nil, &codecError{msg: fmt.Sprintf("Cannot apply the %s framing: %v", req.Framing.Kind, err), cause: err}
	}
	return &encoded{schema: snap.Schema, md: md, message: message, framed: framed}, nil
}

// EncodeRaw converts JSON data to framed protobuf bytes using the resolved snapshot.
func (s *Service) EncodeRaw(ctx context.Context, req entities.CodecRequest) ([]byte, error) {
	out, err := s.encode(ctx, req)
	if err != nil {
		return nil, err
	}
	return out.framed, nil
}

// ValidateJSON encodes JSON and validates the message; a failure to encode it or to run its rules is in the result.
func (s *Service) ValidateJSON(ctx context.Context, req entities.CodecRequest) *entities.ValidationResult {
	out, err := s.encode(ctx, req)
	if err != nil {
		return &entities.ValidationResult{Error: err.Error()}
	}
	return out.schema.Validate(out.md, out.message)
}
