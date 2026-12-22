// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package mcptransport

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/altessa-s/go-normalize"

	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/grpc/status"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	grpchelpers "github.com/dmit-4884/natscope/internal/transports/grpc/helpers"
)

var schemaOptions = &jsonschema.ForOptions{
	TypeSchemas: map[reflect.Type]*jsonschema.Schema{
		reflect.TypeFor[json.RawMessage](): {},
		reflect.TypeFor[JSONObject]():      {Type: "object", AdditionalProperties: &jsonschema.Schema{}},
	},
}

// AddTool registers a typed tool; its input is normalized by `normalize` tags, json.RawMessage fields accept any JSON and handler errors reach
// the agent as sanitized, reason-coded messages. Schemas are serialized once here, so tools/list does not re-marshal them on every call.
// The SDK passes arguments and results through float64, which rounds integers above 2^53, so the arguments are decoded from the bytes the
// agent sent and the result is serialized here.
func AddTool[In, Out any](s *mcp.Server, t *mcp.Tool, h mcp.ToolHandlerFor[In, Out]) {
	t.InputSchema = mustSchema[In]()
	t.OutputSchema = mustSchema[Out]()
	mcp.AddTool(s, t, func(ctx context.Context, req *mcp.CallToolRequest, in In) (*mcp.CallToolResult, any, error) {
		if err := decodeArguments(req.Params.Arguments, &in); err != nil {
			return nil, nil, toolError(ctx, err)
		}
		if err := normalize.Normalize(&in); err != nil {
			return nil, nil, toolError(ctx, err)
		}
		res, out, err := h(ctx, req, in)
		if err != nil {
			return nil, nil, toolError(ctx, err)
		}
		res, err = withOutput(res, out)
		if err != nil {
			return nil, nil, toolError(ctx, err)
		}
		return res, nil, nil
	})
}

// decodeArguments decodes raw, which the SDK has checked against the input schema, into a fresh In.
func decodeArguments[In any](raw json.RawMessage, in *In) error {
	if len(raw) == 0 {
		return nil
	}
	var decoded In
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return Errorf("arguments do not decode: %v", err)
	}
	*in = decoded
	return nil
}

// withOutput puts out into res as structured content and, for clients that read only text, as JSON text.
func withOutput(res *mcp.CallToolResult, out any) (*mcp.CallToolResult, error) {
	raw, err := json.Marshal(out)
	if err != nil {
		return nil, coreerrs.WrapOperation(err, "marshal tool output")
	}
	if res == nil {
		res = &mcp.CallToolResult{}
	}
	res.StructuredContent = json.RawMessage(raw)
	if res.Content == nil {
		res.Content = []mcp.Content{&mcp.TextContent{Text: string(raw)}}
	}
	return res, nil
}

func mustSchema[T any]() json.RawMessage {
	s, err := jsonschema.For[T](schemaOptions)
	var raw json.RawMessage
	if err == nil {
		raw, err = json.Marshal(s)
	}
	if err != nil {
		panic(fmt.Sprintf("mcp: schema for %s: %v", reflect.TypeFor[T](), err))
	}
	return raw
}

type agentError struct {
	msg string
}

func (e *agentError) Error() string { return e.msg }

// Errorf builds an error the agent sees verbatim; any other handler error is sanitized first.
func Errorf(format string, args ...any) error {
	return &agentError{msg: fmt.Sprintf(format, args...)}
}

func toolError(ctx context.Context, err error) error {
	if ae, ok := errors.AsType[*agentError](err); ok {
		return ae
	}
	st := status.Convert(grpchelpers.StatusErrorConvert(ctx, err))
	for _, d := range st.Details() {
		if info, ok := d.(*errdetails.ErrorInfo); ok && info.GetReason() != "" {
			return fmt.Errorf("%s [%s]", st.Message(), info.GetReason())
		}
	}
	return errors.New(st.Message())
}
