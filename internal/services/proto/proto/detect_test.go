// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema/prototest"
	"github.com/dmit-4884/natscope/internal/services/proto/registry"

	"google.golang.org/protobuf/encoding/protowire"

	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
)

const detectProto = `syntax = "proto3";
package det;
message User { string name = 1; int64 id = 2; string email = 3; }
message Note { string text = 1; }
`

type fakeMappings struct {
	mappingssvc.Service
	resolver *natssubject.MappingResolver
	all      entities.SubjectMappings
}

func (f *fakeMappings) Resolver(context.Context) *natssubject.MappingResolver { return f.resolver }

func (f *fakeMappings) ListAll(context.Context) (entities.SubjectMappings, error) { return f.all, nil }

func userWire(name string) []byte {
	var b []byte
	b = protowire.AppendTag(b, 1, protowire.BytesType)
	b = protowire.AppendString(b, name)
	b = protowire.AppendTag(b, 2, protowire.VarintType)
	b = protowire.AppendVarint(b, 7)
	b = protowire.AppendTag(b, 3, protowire.BytesType)
	return protowire.AppendString(b, "a@b")
}

func unknownWire() []byte {
	b := protowire.AppendTag(nil, 9, protowire.VarintType)
	return protowire.AppendVarint(b, 1)
}

func newDetectEnv(t *testing.T, mappings entities.SubjectMappings) (*testEnv, string) {
	t.Helper()
	env := newTestEnv(t)
	env.svc.mappingsService = &fakeMappings{resolver: natssubject.NewMappingResolver(mappings)}
	src, _ := env.createLocal(t, map[string]string{"det.proto": detectProto})
	_, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	require.True(t, outcome.Valid, "diagnostics: %v", outcome.Diagnostics)
	return env, src.Id
}

func TestDetectTypes_Service(t *testing.T) {
	t.Parallel()
	env, sourceID := newDetectEnv(t, nil)

	got, err := env.svc.DetectTypes(t.Context(), userWire("ann"), "", 5)
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, "det.User", got[0].MessageType)
	assert.Equal(t, sourceID, got[0].SourceID)
	assert.Equal(t, LocalRevision, got[0].SourceRevision)
	assert.JSONEq(t, `{"name":"ann","id":"7","email":"a@b"}`, string(got[0].Decoded))

	_, err = env.svc.DetectTypes(t.Context(), userWire("ann"), "missing", 5)
	require.Error(t, err)
}

func detectWith(t *testing.T, env *testEnv, subject string, data []byte) *entities.DecodeResult {
	t.Helper()
	return env.svc.NewDecoder(t.Context(), true).Decode(t.Context(), subject, data)
}

func TestDetect(t *testing.T) {
	t.Parallel()

	t.Run("learns the subject", func(t *testing.T) {
		t.Parallel()
		env, sourceID := newDetectEnv(t, nil)

		r := detectWith(t, env, "users.1001.created", userWire("ann"))
		require.NotNil(t, r)
		assert.True(t, r.Auto)
		assert.Equal(t, entities.DecodeComplete, r.Status)
		assert.Equal(t, "det.User", r.MessageType)
		assert.Equal(t, sourceID, r.SourceID)

		learned, ok := env.svc.learned.Get("users.*.created")
		require.True(t, ok)
		assert.Equal(t, "det.User", learned.messageType)

		next := detectWith(t, env, "users.2002.created", userWire("bob"))
		require.NotNil(t, next)
		assert.JSONEq(t, `{"name":"bob","id":"7","email":"a@b"}`, string(next.Decoded))
	})

	t.Run("foreign payloads do not spoil their subject", func(t *testing.T) {
		t.Parallel()
		env, _ := newDetectEnv(t, nil)

		for range 10 {
			assert.Nil(t, detectWith(t, env, "noise", unknownWire()))
		}
		assert.NotNil(t, detectWith(t, env, "noise", userWire("ann")))
	})

	t.Run("redetects when the learned type stops fitting", func(t *testing.T) {
		t.Parallel()
		env, _ := newDetectEnv(t, nil)
		env.svc.learned.Put("notes", learnedType{sourceID: "gone", messageType: "det.Gone"})

		r := detectWith(t, env, "notes", userWire("ann"))
		require.NotNil(t, r)
		assert.Equal(t, "det.User", r.MessageType)
	})

	t.Run("finds the framing with the type", func(t *testing.T) {
		t.Parallel()
		env, _ := newDetectEnv(t, nil)
		user := userWire("ann")
		for kind, payload := range map[entities.FramingKind][]byte{
			entities.FramingGRPC:      append([]byte{0, 0, 0, 0, byte(len(user))}, user...),
			entities.FramingConfluent: append([]byte{0, 0, 0, 1, 2, 0}, user...),
			entities.FramingDelimited: append([]byte{byte(len(user))}, user...),
		} {
			r := detectWith(t, env, "framed."+string(kind), payload)
			require.NotNil(t, r, kind)
			assert.Equal(t, "det.User", r.MessageType)
			assert.Equal(t, kind, r.Framing.Kind)
			assert.JSONEq(t, `{"name":"ann","id":"7","email":"a@b"}`, string(r.Decoded))

			got, err := env.svc.DetectTypes(t.Context(), payload, "", 5)
			require.NoError(t, err)
			require.NotEmpty(t, got)
			assert.Equal(t, kind, got[0].Framing.Kind)
			assert.JSONEq(t, `{"name":"ann","id":"7","email":"a@b"}`, string(got[0].Decoded))
		}
	})

	t.Run("schema reload forgets", func(t *testing.T) {
		t.Parallel()
		env, _ := newDetectEnv(t, nil)
		require.NotNil(t, detectWith(t, env, "users", userWire("ann")))

		env.svc.notifyReload(t.Context())
		_, ok := env.svc.learned.Get("users")
		assert.False(t, ok)
	})
}

// A page of one type looks the same on every line, however many subjects it spans and wherever the odd ones stand.
func TestDecodeMessages_DetectsTheWholePage(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.svc.mappingsService = &fakeMappings{resolver: natssubject.NewMappingResolver(nil)}
	src, _ := env.createLocal(t, map[string]string{"page.proto": `syntax = "proto3";
package page;
message User { string name = 1; int64 id = 2; }
message Note { string text = 1; string author = 2; }
`})
	_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	name := protowire.AppendString(protowire.AppendTag(nil, 1, protowire.BytesType), "ann")
	user := append(append([]byte{}, name...), 0x10, 7)
	message := func(subject string, data []byte) *entities.Message {
		return &entities.Message{Subject: subject, DataBase64: base64.StdEncoding.EncodeToString(data), ContentType: entities.ContentTypeBinary}
	}
	// The name alone fits both types, so only another message of the subject tells which one it is.
	page := []*entities.Message{message("users.first", name)}
	for i := range 250 {
		page = append(page, message(fmt.Sprintf("users.w%d", i), user))
	}
	page = append(page, message("users.first", user))

	env.svc.DecodeMessages(t.Context(), page, true, nil)
	for _, msg := range page {
		require.NotNil(t, msg.Decoding, msg.Subject)
		assert.Equal(t, "page.User", msg.Decoding.MessageType, msg.Subject)
	}
}

func TestDetect_TieBehindDuplicateSources(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.svc.mappingsService = &fakeMappings{resolver: natssubject.NewMappingResolver(nil)}
	for i, content := range []string{
		"syntax = \"proto3\";\npackage dup;\nmessage Alpha { string name = 1; }\n",
		"syntax = \"proto3\";\npackage dup;\nmessage Alpha { string name = 1; }\n",
		"syntax = \"proto3\";\npackage dup;\nmessage Beta { string title = 1; }\n",
	} {
		dir := t.TempDir()
		writeTree(t, dir, map[string]string{"dup.proto": content})
		src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
			Name: fmt.Sprintf("dup-%d", i), SourceType: entities.SourceTypeLocal, LocalPath: &dir,
		})
		require.NoError(t, err)
		_, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
		require.NoError(t, err)
		require.True(t, outcome.Valid, "diagnostics: %v", outcome.Diagnostics)
	}
	payload := protowire.AppendString(protowire.AppendTag(nil, 1, protowire.BytesType), "x")

	assert.Nil(t, detectWith(t, env, "dup.one", payload))
}

func TestDecodeMessages_Detect(t *testing.T) {
	t.Parallel()
	env, sourceID := newDetectEnv(t, nil)
	newMsg := func(subject string, data []byte) *entities.Message {
		return &entities.Message{
			Subject: subject, DataBase64: base64.StdEncoding.EncodeToString(data), ContentType: entities.DetectContentType(data),
		}
	}

	auto := newMsg("users.created", userWire("ann"))
	text := newMsg("logs", []byte("plain text"))
	env.svc.DecodeMessages(t.Context(), []*entities.Message{auto, text}, true, nil)

	require.NotNil(t, auto.Decoding)
	assert.True(t, auto.Decoding.Auto)
	assert.Equal(t, "det.User", auto.Decoding.MessageType)
	assert.Equal(t, sourceID, auto.Decoding.SourceID)
	assert.JSONEq(t, `{"name":"ann","id":"7","email":"a@b"}`, string(auto.Decoding.Decoded))
	assert.Nil(t, text.Decoding)

	off := newMsg("users.created", userWire("ann"))
	env.svc.DecodeMessages(t.Context(), []*entities.Message{off}, false, nil)
	assert.Nil(t, off.Decoding)
}

func TestDecoder(t *testing.T) {
	t.Parallel()
	env, sourceID := newDetectEnv(t, nil)
	env.svc.mappingsService = &fakeMappings{resolver: natssubject.NewMappingResolver(entities.SubjectMappings{
		{Id: "m1", Pattern: "$KV.notes.>", MessageType: "det.Note", SourceID: sourceID},
	})}
	ctx := t.Context()

	mapped := env.svc.NewDecoder(ctx, false).Decode(ctx, "$KV.notes.a", userWire("ann"))
	require.NotNil(t, mapped)
	assert.Equal(t, "det.Note", mapped.MessageType)
	assert.Equal(t, sourceID, mapped.SourceID)
	assert.False(t, mapped.Auto)
	assert.Equal(t, entities.DecodePartial, mapped.Status)
	assert.Equal(t, 2, mapped.IssueCount)

	auto := env.svc.NewDecoder(ctx, true).Decode(ctx, "$KV.users.a", userWire("ann"))
	require.NotNil(t, auto)
	assert.True(t, auto.Auto)
	assert.Equal(t, "det.User", auto.MessageType)

	assert.Nil(t, env.svc.NewDecoder(ctx, false).Decode(ctx, "$KV.users.b", userWire("ann")))
	assert.Nil(t, env.svc.NewDecoder(ctx, true).Decode(ctx, "$KV.users.c", []byte("plain text")))

	missing := &fakeMappings{resolver: natssubject.NewMappingResolver(entities.SubjectMappings{
		{Id: "m2", Pattern: "$KV.gone.>", MessageType: "det.Note", SourceID: "missing"},
	})}
	env.svc.mappingsService = missing
	broken := env.svc.NewDecoder(ctx, true).Decode(ctx, "$KV.gone.a", userWire("ann"))
	require.NotNil(t, broken)
	assert.Equal(t, entities.DecodeFailed, broken.Status)
	assert.NotEmpty(t, broken.Error)
	assert.Equal(t, "det.Note", broken.MessageType)
}

func TestGeneralizeSubject(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name    string
		subject string
		want    string
	}{
		{name: "static", subject: "orders.created", want: "orders.created"},
		{name: "numeric id", subject: "orders.12345.created", want: "orders.*.created"},
		{name: "short numeric id", subject: "orders.7", want: "orders.*"},
		{name: "uuid", subject: "users.3f2b8c1e-9a4d-4c2b-8f1e-2d3c4b5a6f7e.events", want: "users.*.events"},
		{name: "names with digits kept", subject: "v1.eu2.ipv4.orders", want: "v1.eu2.ipv4.orders"},
		{name: "long id with digits", subject: "device.a1b2c3d4e5.state", want: "device.*.state"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, generalizeSubject(tt.subject))
		})
	}
}

// Hundreds of types can fit a dense payload, and each of them would read it anew.
func TestDetect_APayloadTooLargeForEveryType(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.svc.mappingsService = &fakeMappings{resolver: natssubject.NewMappingResolver(nil)}
	var file strings.Builder
	file.WriteString("syntax = \"proto3\";\npackage many;\n")
	for i := range 300 {
		fmt.Fprintf(&file, "message List%d { repeated int64 ids = 1; string note = 2; }\n", i)
	}
	src, _ := env.createLocal(t, map[string]string{"many.proto": file.String()})
	_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	dense := bytes.Repeat([]byte{0x08, 0x01}, 1<<20)

	got := detectWith(t, env, "dense", dense)
	require.NotNil(t, got)
	assert.Equal(t, entities.DecodeFailed, got.Status)
	assert.Equal(t, tooManyTypesReason, got.Error)

	candidates, err := env.svc.DetectTypes(t.Context(), dense, "", 3)
	require.NoError(t, err)
	require.Len(t, candidates, 3, "a person still gets the likeliest types")
	assert.Zero(t, candidates[0].UnknownBytes)

	assert.Nil(t, detectWith(t, env, "small", dense[:200]), "every type was tried, and they all fit alike")
}

func TestConfident(t *testing.T) {
	t.Parallel()
	schema := prototest.Schema(t, map[string]string{"c.proto": "syntax = \"proto3\"; package det; message User {} message Twin {}"})
	fit := func(source, name string, score, unknownBytes int, framing entities.FramingKind) candidate {
		md, ok := schema.Message(name)
		require.True(t, ok)
		return candidate{
			Candidate: protoschema.Candidate{Message: md, Score: score, UnknownBytes: unknownBytes},
			snap:      &registry.Snapshot{SourceID: source}, framing: entities.Framing{Kind: framing},
		}
	}
	user := fit("a", "det.User", 93, 0, "")
	tests := []struct {
		name       string
		candidates []candidate
		want       bool
	}{
		{name: "none"},
		{name: "clear winner", candidates: []candidate{user, fit("a", "det.Twin", 44, 0, "")}, want: true},
		{name: "unknown bytes", candidates: []candidate{fit("a", "det.User", 93, 1, "")}},
		{name: "low score", candidates: []candidate{fit("a", "det.User", autoDetectMinScore-1, 0, "")}},
		{name: "tie with another type", candidates: []candidate{user, fit("a", "det.Twin", 93, 0, "")}},
		{name: "same type in two sources", candidates: []candidate{user, fit("b", "det.User", 93, 0, "")}, want: true},
		{name: "tie behind a duplicate", candidates: []candidate{user, fit("b", "det.User", 93, 0, ""), fit("c", "det.Twin", 93, 0, "")}},
		{name: "tie with the same type in a framing", candidates: []candidate{user, fit("a", "det.User", 93, 0, entities.FramingDelimited)}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			_, ok := confident(tt.candidates)
			assert.Equal(t, tt.want, ok)
		})
	}
}
