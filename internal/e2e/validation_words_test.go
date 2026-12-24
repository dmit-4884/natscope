// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package e2e

import (
	"strings"
	"testing"

	"buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go/buf/validate"
	"connectrpc.com/connect"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/reflect/protoregistry"

	badrequestv1 "github.com/altessa-s/proto-gen-go/io/altessa/badrequest/v1"
	connectionspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/connections"
	templatespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/templates/v1/templates"
	natspb "github.com/dmit-4884/natscope/proto/gen/types/nats"
)

// TestValidationSpeaksInWords guards the texts of refused fields: a string.pattern rule would show the user its regular
// expression, so such a check is a CEL rule with a message.
func TestValidationSpeaksInWords(t *testing.T) {
	var fields func(messages protoreflect.MessageDescriptors)
	fields = func(messages protoreflect.MessageDescriptors) {
		for i := range messages.Len() {
			message := messages.Get(i)
			for j := range message.Fields().Len() {
				field := message.Fields().Get(j)
				rules, ok := proto.GetExtension(field.Options(), validate.E_Field).(*validate.FieldRules)
				if !ok {
					continue
				}
				for _, r := range []*validate.FieldRules{rules, rules.GetRepeated().GetItems(), rules.GetMap().GetKeys(), rules.GetMap().GetValues()} {
					assert.Empty(t, r.GetString().GetPattern(), "%s: use a cel rule with a message", field.FullName())
				}
			}
			fields(message.Messages())
		}
	}
	protoregistry.GlobalFiles.RangeFiles(func(file protoreflect.FileDescriptor) bool {
		if strings.HasPrefix(string(file.Package()), "natscope.") {
			fields(file.Messages())
		}
		return true
	})

	env := setupE2E(t)
	refusal := func(err error) string {
		var connErr *connect.Error
		require.ErrorAs(t, err, &connErr)
		for _, detail := range connErr.Details() {
			if msg, valErr := detail.Value(); valErr == nil {
				if br, ok := msg.(*badrequestv1.BadRequest); ok {
					return br.GetFieldViolations()[0].GetMessage()
				}
			}
		}
		return ""
	}

	for _, url := range []string{"http://x", "a b", "nats://", "user@"} {
		_, err := env.connections.CreateConnection(t.Context(), connect.NewRequest(&connectionspb.CreateConnectionRequest{Name: "bad", Urls: []string{url}}))
		assert.Contains(t, refusal(err), "enter a server as nats://host:port", url)
	}
	for _, url := range []string{"сервер.рф", "localhost", "[::1]:4222", "user:pass@host:4222", "tls://host"} {
		_, err := env.connections.CreateConnection(t.Context(), connect.NewRequest(&connectionspb.CreateConnectionRequest{Name: url, Urls: []string{url}}))
		assert.NoError(t, err, url)
	}
	_, err := env.connections.CreateConnection(t.Context(), connect.NewRequest(&connectionspb.CreateConnectionRequest{Name: "a\u200bb", Urls: []string{"localhost"}}))
	assert.Equal(t, "remove the control or invisible characters", refusal(err))
	_, err = env.templates.CreateTemplate(t.Context(), connect.NewRequest(&templatespb.CreateTemplateRequest{Name: "t", Headers: []*natspb.MessageHeader{{Name: "a b", Values: []string{"x"}}}}))
	assert.Equal(t, "a header name has letters, digits and !#$%&'*+-.^_`|~ only", refusal(err))
}
