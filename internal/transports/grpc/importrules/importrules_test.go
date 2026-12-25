// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package importrules_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/transports/grpc/importrules"
)

func TestRules(t *testing.T) {
	t.Parallel()
	rules := importrules.New()
	url := []string{"nats://localhost:4222"}

	tests := []struct {
		name string
		err  error
		// want starts the reason the user reads; empty for an item that is fine.
		want string
	}{
		{name: "connection", err: rules.Connection(&entities.SavedConnectionCreate{
			Name: "prod", URLs: url,
			Auth:  &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: new("bob")},
			Label: &entities.ConnectionLabel{Text: "PROD", Color: entities.LabelColorRed},
		})},
		{name: "connection without servers", err: rules.Connection(&entities.SavedConnectionCreate{Name: "prod"}), want: "the server address is missing"},
		{name: "connection with a wrong server", err: rules.Connection(&entities.SavedConnectionCreate{
			Name: "prod", URLs: []string{"nats://h:4222", "http://h"},
		}), want: "server 2: "},
		{name: "connection with a long label", err: rules.Connection(&entities.SavedConnectionCreate{
			Name: "prod", URLs: url, Label: &entities.ConnectionLabel{Text: strings.Repeat("x", 17)},
		}), want: "label text: "},
		{name: "source", err: rules.Source(&entities.ProtoSourceCreate{Name: "shop", SourceType: entities.SourceTypeGit})},
		{name: "source with a control character", err: rules.Source(&entities.ProtoSourceCreate{Name: "a\x00b"}), want: "name: "},
		{name: "mapping", err: rules.Mapping(&entities.SubjectMappingCreate{Pattern: "a.>", MessageType: "T", SourceID: "s"})},
		{name: "mapping without a type", err: rules.Mapping(&entities.SubjectMappingCreate{Pattern: "a.>", SourceID: "s"}), want: "the message type is missing"},
		{name: "template", err: rules.Template(&entities.MessageTemplateCreate{Name: "order", Subject: "orders.*", Data: "{}"})},
		{name: "template with a header of two values", err: rules.Template(&entities.MessageTemplateCreate{
			Name: "order", Subject: "orders.*.>", Headers: map[string][]string{"X-A": {"one", "two"}},
		})},
		{name: "template with a header of two lines", err: rules.Template(&entities.MessageTemplateCreate{
			Name: "order", Headers: map[string][]string{"A": {"x"}, "B": {"a\nb"}},
		}), want: `header "B": a header value is one line`},
		{name: "template with a header name no message can have", err: rules.Template(&entities.MessageTemplateCreate{
			Name: "order", Headers: map[string][]string{"A": {"x"}, "X-Кир": {"y"}},
		}), want: `header "X-Кир": a header name has letters, digits`},
		{name: "template with a space in the subject", err: rules.Template(&entities.MessageTemplateCreate{Name: "order", Subject: "a b"}), want: "subject: a subject has no spaces"},
		{name: "template with an empty part", err: rules.Template(&entities.MessageTemplateCreate{Name: "order", Subject: "a..b"}), want: "subject: "},
		{name: "template with > in the middle", err: rules.Template(&entities.MessageTemplateCreate{Name: "order", Subject: "a.>.b"}), want: "subject: "},
		{name: "template without a name", err: rules.Template(&entities.MessageTemplateCreate{Subject: "orders.*"}), want: "the name is missing"},
		{name: "settings", err: rules.Settings(&entities.UserSettingsUpdate{Messages: &entities.MessageSettings{DefaultPageSize: new(int32(50))}})},
		{name: "settings out of range", err: rules.Settings(&entities.UserSettingsUpdate{Messages: &entities.MessageSettings{DefaultPageSize: new(int32(501))}}), want: "messages default page size: "},
		{name: "settings without a publish timeout", err: rules.Settings(&entities.UserSettingsUpdate{Publish: &entities.PublishSettings{PublishTimeoutSec: new(int32(0))}}), want: "publish publish timeout sec: "},
		{name: "settings with an indent nobody can choose", err: rules.Settings(&entities.UserSettingsUpdate{Display: &entities.DisplaySettings{JsonIndentSize: new(int32(3))}}), want: "display json indent size: "},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if tt.want == "" {
				require.NoError(t, tt.err)
				return
			}
			var refused *errs.InvalidRequestError
			require.ErrorAs(t, tt.err, &refused)
			assert.True(t, strings.HasPrefix(refused.Reason, tt.want), refused.Reason)
		})
	}
}
