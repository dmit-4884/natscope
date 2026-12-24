// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package schema holds the MCP tools over the Protobuf registry: message types, subject mappings, decoding and validation.
package schema

import (
	"github.com/modelcontextprotocol/go-sdk/mcp"

	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	mcptransport "github.com/dmit-4884/natscope/internal/transports/mcp"
)

const (
	defaultTypesLimit  = 200
	maxTypesLimit      = 2000
	defaultDetectLimit = 5
	maxDetectLimit     = 50
)

// Toolset serves the schema tools.
type Toolset struct {
	registry protosvc.Registry
	codec    protosvc.Codec
	mappings mappingssvc.Service
	schemas  *mcptransport.Schemas
}

// New creates the schema toolset.
func New(registry protosvc.Registry, codec protosvc.Codec, mappings mappingssvc.Service, schemas *mcptransport.Schemas) *Toolset {
	return &Toolset{registry: registry, codec: codec, mappings: mappings, schemas: schemas}
}

// Register adds the toolset's tools to s.
func (t *Toolset) Register(s *mcp.Server) {
	mcptransport.AddTool(s, &mcp.Tool{
		Name:        "list_message_types",
		Description: "List the Protobuf message types natscope has compiled from its proto sources, optionally filtered by name.",
		Annotations: mcptransport.ReadOnly("List message types"),
	}, t.listTypes)

	mcptransport.AddTool(s, &mcp.Tool{
		Name:        "describe_message_type",
		Description: "Show a Protobuf message type's fields and an example JSON payload that encodes to it.",
		Annotations: mcptransport.ReadOnly("Describe message type"),
	}, t.describeType)

	mcptransport.AddTool(s, &mcp.Tool{
		Name: "resolve_subject",
		Description: "Explain how natscope decodes a subject: the matching subject mapping, its Protobuf type and source, " +
			"and whether that mapping currently resolves. Use it when payloads come back undecoded.",
		Annotations: mcptransport.ReadOnly("Resolve subject"),
	}, t.resolveSubject)

	mcptransport.AddTool(s, &mcp.Tool{
		Name:        "list_mappings",
		Description: "List every subject mapping (subject pattern → Protobuf message type).",
		Annotations: mcptransport.ReadOnly("List mappings"),
	}, t.listMappings)

	mcptransport.AddTool(s, &mcp.Tool{
		Name: "decode_payload",
		Description: "Decode a base64 Protobuf payload to JSON, either as an explicit message type or through the mapping of a subject; " +
			"with neither, dump its wire fields without a schema. decodeStatus tells whether decoded holds everything, " +
			"decodeIssues names the values it does not.",
		Annotations: mcptransport.ReadOnly("Decode payload"),
	}, t.decode)

	mcptransport.AddTool(s, &mcp.Tool{
		Name: "detect_message_type",
		Description: "Guess which Protobuf message type a base64 payload is: every loaded type is tried and ranked by how well " +
			"the bytes decode. Use it for payloads on subjects without a mapping, then save the winner, with its framing, as a subject mapping.",
		Annotations: mcptransport.ReadOnly("Detect message type"),
	}, t.detect)

	mcptransport.AddTool(s, &mcp.Tool{
		Name: "validate_payload",
		Description: "Check a JSON payload against a Protobuf message type: it must encode and pass the type's buf.validate rules. " +
			"Nothing is published.",
		Annotations: mcptransport.ReadOnly("Validate payload"),
	}, t.validate)

	mcptransport.AddTool(s, &mcp.Tool{
		Name:        "get_schema_status",
		Description: "Report how many Protobuf message types are loaded, any load error, and conflicts between proto sources.",
		Annotations: mcptransport.ReadOnly("Get schema status"),
	}, t.status)
}
