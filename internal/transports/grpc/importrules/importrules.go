// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

// Package importrules checks the items of a workspace file against the rules of the API contract: each item becomes the
// request that would create it, and the request has to be valid.
package importrules

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"buf.build/go/protovalidate"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/transports/grpc/pbconv"

	"google.golang.org/protobuf/proto"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
	mappingspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/mappings/v1/mappings"
	connectionspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/nats/v1/connections"
	sourcespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/proto/v1/sources"
	settingspb "github.com/dmit-4884/natscope/proto/gen/services/grpc/settings/v1/settings"
	templatespb "github.com/dmit-4884/natscope/proto/gen/services/grpc/templates/v1/templates"
	protopb "github.com/dmit-4884/natscope/proto/gen/types/proto"
)

var _ workspacesvc.Rules = Rules{}

// Rules are the request rules of the API.
type Rules struct{}

// New returns the request rules of the API.
func New() Rules { return Rules{} }

func (Rules) Connection(in *entities.SavedConnectionCreate) error {
	return check(convert.Convert(in, &connectionspb.CreateConnectionRequest{}, pbconv.ProtoCodecs))
}

// Source checks everything but the type of the source, which the service names in its own words.
func (Rules) Source(in *entities.ProtoSourceCreate) error {
	req := convert.Convert(in, &sourcespb.CreateSourceRequest{}, convert.WithIgnoreFields("SourceType"))
	req.SourceType = protopb.SourceType_SOURCE_TYPE_UPLOAD
	return check(req)
}

func (Rules) Mapping(in *entities.SubjectMappingCreate) error {
	return check(convert.Convert(in, &mappingspb.CreateMappingRequest{}, convert.WithIgnoreFields("Framing")))
}

func (Rules) Template(in *entities.MessageTemplateCreate) error {
	req := convert.Convert(in, &templatespb.CreateTemplateRequest{}, convert.WithIgnoreFields("Headers"))
	req.Headers = pbconv.MessageHeadersToProto(in.Headers)
	return check(req)
}

func (Rules) Settings(in *entities.UserSettingsUpdate) error {
	return check(convert.Convert(in, &settingspb.UpdateSettingsRequest{}))
}

var itemPath = regexp.MustCompile(`^(urls|headers)\[(\d+)\]$`)

// fieldName is the name of a field for the reader of a workspace file, such as "server 1" for urls[0]. A header goes by
// its own name, as the file has no order of headers.
func fieldName(path string, req proto.Message) string {
	if path == "urls" {
		return "server address"
	}
	if m := itemPath.FindStringSubmatch(path); m != nil {
		index, err := strconv.Atoi(m[2])
		template, isTemplate := req.(*templatespb.CreateTemplateRequest)
		switch {
		case err != nil:
		case m[1] == "urls":
			return fmt.Sprintf("server %d", index+1)
		case isTemplate && index < len(template.Headers):
			return fmt.Sprintf("header %q", template.Headers[index].GetName())
		}
	}
	return strings.NewReplacer("_", " ", ".", " ").Replace(path)
}

// check names the first rule that req breaks.
func check(req proto.Message) error {
	err := protovalidate.Validate(req)
	if broken, ok := errors.AsType[*protovalidate.ValidationError](err); ok && len(broken.Violations) > 0 {
		violation := broken.Violations[0].Proto
		field := fieldName(protovalidate.FieldPathString(violation.GetField()), req)
		switch violation.GetRuleId() {
		case "required", "repeated.min_items":
			return errs.InvalidRequest("the %s is missing", field)
		}
		return errs.InvalidRequest("%s: %s", field, violation.GetMessage())
	}
	if err != nil {
		return coreerrs.WrapOperation(err, "check request rules")
	}
	return nil
}
