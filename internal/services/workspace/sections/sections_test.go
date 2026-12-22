// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/altessa-s/go-convert"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
	"github.com/dmit-4884/natscope/internal/transports/grpc/importrules"

	connectionssvc "github.com/dmit-4884/natscope/internal/services/connections"
	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
	mappingsService "github.com/dmit-4884/natscope/internal/services/mappings/mappings"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	settingsService "github.com/dmit-4884/natscope/internal/services/settings/settings"
	templatesService "github.com/dmit-4884/natscope/internal/services/templates/templates"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
	mappingssqlite "github.com/dmit-4884/natscope/internal/storages/mappings/sqlite"
	settingssqlite "github.com/dmit-4884/natscope/internal/storages/settings/sqlite"
	templatessqlite "github.com/dmit-4884/natscope/internal/storages/templates/sqlite"
)

var rules = importrules.New()

const secretSubstrings = "password token nkey credentials jwt clientKey clientCert privatekey"

// assertNoSecrets fails if the payload contains any secret-looking key or supplied secret value.
func assertNoSecrets(t *testing.T, payload []byte, values ...string) {
	t.Helper()
	lower := strings.ToLower(string(payload))
	for kw := range strings.FieldsSeq(secretSubstrings) {
		assert.NotContainsf(t, lower, kw, "export must not contain %q", kw)
	}
	for _, v := range values {
		assert.NotContainsf(t, string(payload), v, "export must not contain secret value %q", v)
	}
}

func TestConnectionsExport_HasNoSecrets(t *testing.T) {
	t.Parallel()
	conn := &entities.SavedConnection{
		Name: "prod",
		URLs: []string{"nats://prod:4222"},
		Auth: &entities.AuthConfig{
			Method:      entities.AuthMethodUserPass,
			Username:    new("admin"),
			Password:    new("super-secret-pw"),
			Token:       new("tok-123"),
			NkeySeed:    new("SU-nkey"),
			Credentials: new("creds-blob"),
			JWT:         new("jwt-blob"),
		},
		TLS: &entities.TlsConfig{
			CaCert:     new("-----CA-----"),
			ClientCert: new("-----CLIENT-CERT-----"),
			ClientKey:  new("-----PRIVATEKEY-----"),
			SkipVerify: true,
		},
	}
	payload, err := json.Marshal(newItemsPayload([]connectionItem{redactConnection(conn)}))
	require.NoError(t, err)

	assertNoSecrets(t, payload,
		"super-secret-pw", "tok-123", "SU-nkey", "creds-blob", "jwt-blob", "-----CLIENT-CERT-----", "-----PRIVATEKEY-----")

	// Non-secret fields survive.
	s := string(payload)
	assert.Contains(t, s, "prod")
	assert.Contains(t, s, "admin")        // username is not secret
	assert.Contains(t, s, "-----CA-----") // public CA cert is shareable
}

func TestProtoSourcesExport_HasNoToken(t *testing.T) {
	t.Parallel()
	src := &entities.ProtoSource{
		Name:       "git-src",
		SourceType: entities.SourceTypeGit,
		Repository: "https://github.com/acme/proto.git",
		Token:      new("ghp_supersecret"),
	}
	payload, err := json.Marshal(newItemsPayload([]protoSourceItem{redactProtoSource(src)}))
	require.NoError(t, err)
	assertNoSecrets(t, payload, "ghp_supersecret")
	assert.Contains(t, string(payload), "git-src")
	assert.Contains(t, string(payload), "acme/proto.git")
}

type fakeSources struct {
	protosvc.SourceManager
	items     entities.ProtoSources
	created   []*entities.ProtoSourceCreate
	replaced  bool
	selected  map[string]string
	failRef   string
	stored    map[string]*entities.SchemaUpload
	uploads   []entities.SchemaUpload
	refreshed []string
	outcome   entities.CompileOutcome
}

func (f *fakeSources) ListAllSources(context.Context) (entities.ProtoSources, error) {
	return f.items, nil
}

func (f *fakeSources) UploadedSchema(_ context.Context, sourceID string) (*entities.SchemaUpload, error) {
	return f.stored[sourceID], nil
}

func (f *fakeSources) UploadSchema(
	_ context.Context,
	_ string,
	upload entities.SchemaUpload,
) (*entities.ProtoSource, *entities.CompileOutcome, error) {
	f.uploads = append(f.uploads, upload)
	return nil, &entities.CompileOutcome{Valid: true}, nil
}

func (f *fakeSources) CreateSources(_ context.Context, in []*entities.ProtoSourceCreate) (entities.ProtoSources, error) {
	f.created = in
	sources := make(entities.ProtoSources, len(in))
	for i, item := range in {
		sources[i] = convert.Convert(item, entities.ProtoSourceNew())
		sources[i].Enabled = !item.Disabled
	}
	return sources, nil
}

func (f *fakeSources) ReplaceSources(ctx context.Context, in []*entities.ProtoSourceCreate) (entities.ProtoSources, error) {
	f.replaced = true
	return f.CreateSources(ctx, in)
}

func (f *fakeSources) RefreshSource(_ context.Context, sourceID string) (*entities.ProtoSource, *entities.CompileOutcome, error) {
	f.refreshed = append(f.refreshed, sourceID)
	return nil, &f.outcome, nil
}

func (f *fakeSources) ValidateCreateSource(in *entities.ProtoSourceCreate) error {
	if in.SourceType == "" {
		return errs.ErrInvalidRequest
	}
	return nil
}

func (f *fakeSources) ValidateUpload(_ context.Context, _ *entities.ProtoSourceCreate, upload entities.SchemaUpload) error {
	if bytes.Equal(upload.DescriptorSet, []byte("broken")) {
		return errs.ErrInvalidRequest
	}
	return nil
}

func (f *fakeSources) SelectRef(_ context.Context, sourceID, ref string) (*entities.ProtoSource, *entities.CompileOutcome, error) {
	if ref == f.failRef {
		return nil, nil, errs.ErrProtoRefNotFound
	}
	f.selected[sourceID] = ref
	return nil, &entities.CompileOutcome{Valid: true}, nil
}

func TestProtoSourcesSection_RoundTripsSelectedRef(t *testing.T) {
	t.Parallel()
	src := &entities.ProtoSource{
		Name: "git-src", SourceType: entities.SourceTypeGit, Repository: "https://github.com/acme/proto.git",
		SelectedRef: &entities.ProtoRef{Name: "main", Kind: entities.RefKindBranch, Revision: "abc"},
	}
	broken := &entities.ProtoSource{
		Name: "broken", SourceType: entities.SourceTypeGit, Repository: "https://github.com/acme/other.git",
		SelectedRef: &entities.ProtoRef{Name: "gone", Kind: entities.RefKindTag, Revision: "def"},
	}
	payload, err := json.Marshal(newItemsPayload([]protoSourceItem{redactProtoSource(src), redactProtoSource(broken)}))
	require.NoError(t, err)
	assert.Contains(t, string(payload), `"ref":"refs/heads/main"`)
	assert.NotContains(t, string(payload), "abc", "revisions are not exported")

	fake := &fakeSources{selected: map[string]string{}, failRef: "refs/tags/gone"}
	res, err := NewProtoSourcesSection(fake, rules).Import(t.Context(), payload, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, int32(2), res.Created)
	require.Len(t, fake.created, 2)
	var picked []string
	for _, ref := range fake.selected {
		picked = append(picked, ref)
	}
	assert.Equal(t, []string{"refs/heads/main"}, picked)
	require.NotEmpty(t, res.Warnings)
	assert.Contains(t, strings.Join(res.Warnings, "\n"), `source "broken": ref "refs/tags/gone" not selected`)
}

func TestProtoSourcesSection_RoundTripsUploads(t *testing.T) {
	t.Parallel()
	files := entities.ProtoSourceNew(func(s *entities.ProtoSource) {
		s.Name, s.SourceType = "uploaded files", entities.SourceTypeUpload
		s.ActiveSchema = &entities.SchemaRevision{Revision: "aaa"}
	})
	set := entities.ProtoSourceNew(func(s *entities.ProtoSource) {
		s.Name, s.SourceType = "uploaded set", entities.SourceTypeUpload
		s.ActiveSchema = &entities.SchemaRevision{Revision: "bbb"}
	})
	empty := entities.ProtoSourceNew(func(s *entities.ProtoSource) { s.Name, s.SourceType = "nothing yet", entities.SourceTypeUpload })
	exporter := &fakeSources{
		items: entities.ProtoSources{files, set, empty},
		stored: map[string]*entities.SchemaUpload{
			files.Id: {Files: []entities.ProtoFileEntry{{Path: "shop/order.proto", Content: "syntax = \"proto3\";"}}},
			set.Id:   {DescriptorSet: []byte{1, 2, 3}},
		},
	}
	payload, err := NewProtoSourcesSection(exporter, rules).Export(t.Context())
	require.NoError(t, err)

	importer := &fakeSources{selected: map[string]string{}}
	res, err := NewProtoSourcesSection(importer, rules).Import(t.Context(), payload, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, int32(3), res.Created)
	assert.Empty(t, res.Warnings)
	require.Len(t, importer.uploads, 2)
	assert.Equal(t, []entities.ProtoFileEntry{{Path: "shop/order.proto", Content: "syntax = \"proto3\";"}}, importer.uploads[0].Files)
	assert.Equal(t, []byte{1, 2, 3}, importer.uploads[1].DescriptorSet)
}

// --- mappings section roundtrip (real SQLite-backed service) ---

func newMappingsSvc(t *testing.T) mappingssvc.Service {
	t.Helper()
	return mappingsService.New(mappingssqlite.New(storagetest.Open(t)))
}

func TestMappingsSection_ExportThenImportMerge(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	src := newMappingsSvc(t)
	confluent := entities.Framing{Kind: entities.FramingConfluent, SchemaID: 12}
	custom := entities.Framing{Kind: entities.FramingCustom, Prefix: []byte{0xca, 0xfe}}
	_, err := src.Create(ctx, &entities.SubjectMappingCreate{Pattern: "a.*", MessageType: "pkg.A", SourceID: "s1", Framing: confluent})
	require.NoError(t, err)
	_, err = src.Create(ctx, &entities.SubjectMappingCreate{Pattern: "b.*", MessageType: "pkg.B", SourceID: "s1", Framing: custom})
	require.NoError(t, err)

	raw, err := NewMappingsSection(src, nil, rules).Export(ctx)
	require.NoError(t, err)

	// Fresh target with one overlapping pattern (a.*) and one unique (c.*).
	dst := newMappingsSvc(t)
	_, err = dst.Create(ctx, &entities.SubjectMappingCreate{Pattern: "a.*", MessageType: "old.A", SourceID: "s1"})
	require.NoError(t, err)
	_, err = dst.Create(ctx, &entities.SubjectMappingCreate{Pattern: "c.*", MessageType: "pkg.C", SourceID: "s1"})
	require.NoError(t, err)

	section := NewMappingsSection(dst, nil, rules)

	rep, err := section.Validate(ctx, raw, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, int32(1), rep.Created, "b.* is new")
	assert.Equal(t, int32(1), rep.Updated, "a.* overlaps")
	assert.Equal(t, []string{"a.*"}, rep.Conflicts)

	res, err := section.Import(ctx, raw, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, int32(1), res.Created)
	assert.Equal(t, int32(1), res.Updated)

	all, err := dst.ListAll(ctx)
	require.NoError(t, err)
	got := map[string]string{}
	framings := map[string]entities.Framing{}
	for _, m := range all {
		got[m.Pattern] = m.MessageType
		framings[m.Pattern] = m.Framing
	}
	assert.Equal(t, confluent, framings["a.*"], "the update carries the framing")
	assert.Equal(t, custom, framings["b.*"])
	assert.Equal(t, entities.Framing{}, framings["c.*"])
	assert.Equal(t, "pkg.A", got["a.*"], "a.* updated from import")
	assert.Equal(t, "pkg.B", got["b.*"], "b.* created")
	assert.Equal(t, "pkg.C", got["c.*"], "c.* untouched by merge")
}

func TestMappingsSection_ImportReplace(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	src := newMappingsSvc(t)
	_, _ = src.Create(ctx, &entities.SubjectMappingCreate{Pattern: "x.*", MessageType: "pkg.X", SourceID: "s1"})
	raw, err := NewMappingsSection(src, nil, rules).Export(ctx)
	require.NoError(t, err)

	dst := newMappingsSvc(t)
	_, _ = dst.Create(ctx, &entities.SubjectMappingCreate{Pattern: "old.*", MessageType: "old", SourceID: "s1"})
	_, _ = dst.Create(ctx, &entities.SubjectMappingCreate{Pattern: "stale.*", MessageType: "stale", SourceID: "s1"})

	section := NewMappingsSection(dst, nil, rules)
	res, err := section.Import(ctx, raw, entities.WorkspaceStrategyReplace)
	require.NoError(t, err)
	assert.Equal(t, int32(2), res.Deleted)
	assert.Equal(t, int32(1), res.Created)

	all, err := dst.ListAll(ctx)
	require.NoError(t, err)
	require.Len(t, all, 1)
	assert.Equal(t, "x.*", all[0].Pattern)
}

func mappingKeys(t *testing.T, svc mappingssvc.Service) []string {
	t.Helper()
	all, err := svc.ListAll(t.Context())
	require.NoError(t, err)
	out := make([]string, 0, len(all))
	for _, m := range all {
		out = append(out, m.Pattern+" "+m.MessageType+" "+m.SourceID)
	}
	return out
}

func namedSource(id, name string) *entities.ProtoSource {
	return entities.ProtoSourceNew(func(s *entities.ProtoSource) { s.Id, s.Name = id, name })
}

// TestMappingsSection_MergeTellsMappingsOfOnePatternApart merges into a workspace that knows the sources "orders" (o) and "refunds" (r).
func TestMappingsSection_MergeTellsMappingsOfOnePatternApart(t *testing.T) {
	t.Parallel()
	sources := &fakeSources{items: entities.ProtoSources{namedSource("o", "orders"), namedSource("r", "refunds")}}

	tests := []struct {
		name             string
		local            []*entities.SubjectMappingCreate
		items            []mappingItem
		want             []string
		created, updated int32
	}{
		{
			name: "both are here",
			local: []*entities.SubjectMappingCreate{
				{Pattern: "x.>", MessageType: "old", SourceID: "o"}, {Pattern: "x.>", MessageType: "old", SourceID: "r"},
			},
			items: []mappingItem{
				{Pattern: "x.>", MessageType: "A", SourceName: "orders"}, {Pattern: "x.>", MessageType: "B", SourceName: "refunds"},
			},
			want:    []string{"x.> A o", "x.> B r"},
			updated: 2,
		},
		{
			name:  "one is here",
			local: []*entities.SubjectMappingCreate{{Pattern: "x.>", MessageType: "old", SourceID: "o"}},
			items: []mappingItem{
				{Pattern: "x.>", MessageType: "B", SourceName: "refunds"}, {Pattern: "x.>", MessageType: "A", SourceName: "orders"},
			},
			want:    []string{"x.> A o", "x.> B r"},
			created: 1, updated: 1,
		},
		{
			name:    "an unknown source falls back to the only mapping of the pattern",
			local:   []*entities.SubjectMappingCreate{{Pattern: "x.>", MessageType: "old", SourceID: "o"}},
			items:   []mappingItem{{Pattern: "x.>", MessageType: "A", SourceName: "elsewhere", SourceID: "e", PinnedFingerprint: new("fp")}},
			want:    []string{"x.> A o"},
			updated: 1,
		},
		{
			name: "an unknown source does not choose between two mappings",
			local: []*entities.SubjectMappingCreate{
				{Pattern: "x.>", MessageType: "old", SourceID: "o"}, {Pattern: "x.>", MessageType: "old", SourceID: "r"},
			},
			items:   []mappingItem{{Pattern: "x.>", MessageType: "A", SourceName: "elsewhere", SourceID: "e"}},
			want:    []string{"x.> old o", "x.> old r", "x.> A e"},
			created: 1,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			svc := newMappingsSvc(t)
			for _, in := range tt.local {
				_, err := svc.Create(t.Context(), in)
				require.NoError(t, err)
			}
			section := NewMappingsSection(svc, sources, rules)
			raw, err := json.Marshal(newItemsPayload(tt.items))
			require.NoError(t, err)

			rep, err := section.Validate(t.Context(), raw, entities.WorkspaceStrategyMerge)
			require.NoError(t, err)
			assert.Equal(t, [2]int32{tt.created, tt.updated}, [2]int32{rep.Created, rep.Updated})
			res, err := section.Import(t.Context(), raw, entities.WorkspaceStrategyMerge)
			require.NoError(t, err)
			assert.Equal(t, [2]int32{tt.created, tt.updated}, [2]int32{res.Created, res.Updated})
			assert.ElementsMatch(t, tt.want, mappingKeys(t, svc))

			all, err := svc.ListAll(t.Context())
			require.NoError(t, err)
			for _, m := range all {
				assert.Nil(t, m.PinnedFingerprint, "a pin of another source is not taken over")
			}
		})
	}
}

func TestMappingsSection_RefusesABadFileBeforeChangingAnything(t *testing.T) {
	t.Parallel()
	ok := mappingItem{Pattern: "ok", MessageType: "T", SourceID: "s"}
	tests := map[string]struct {
		items []mappingItem
		want  error
	}{
		"a malformed pattern":     {items: []mappingItem{ok, {Pattern: "a..b", MessageType: "T", SourceID: "s"}}, want: errs.ErrNATSInvalidArgument},
		"no message type":         {items: []mappingItem{ok, {Pattern: "a.b", SourceID: "s"}}, want: errs.ErrInvalidRequest},
		"no source":               {items: []mappingItem{ok, {Pattern: "a.b", MessageType: "T"}}, want: errs.ErrInvalidRequest},
		"a mapping listed twice":  {items: []mappingItem{ok, ok}, want: errs.ErrMappingDuplicateInBatch},
		"twice but for the space": {items: []mappingItem{ok, {Pattern: " ok ", MessageType: "T", SourceID: "s"}}, want: errs.ErrMappingDuplicateInBatch},
	}
	for name, tt := range tests {
		for _, strategy := range []entities.WorkspaceStrategy{entities.WorkspaceStrategyReplace, entities.WorkspaceStrategyMerge} {
			t.Run(name+" "+string(strategy), func(t *testing.T) {
				t.Parallel()
				svc := newMappingsSvc(t)
				_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{Pattern: "old", MessageType: "T", SourceID: "s"})
				require.NoError(t, err)
				section := NewMappingsSection(svc, nil, rules)
				raw, err := json.Marshal(newItemsPayload(tt.items))
				require.NoError(t, err)

				_, err = section.Validate(t.Context(), raw, strategy)
				require.ErrorIs(t, err, tt.want)
				_, err = section.Import(t.Context(), raw, strategy)
				require.ErrorIs(t, err, tt.want)
				assert.Equal(t, []string{"old T s"}, mappingKeys(t, svc))
			})
		}
	}
}

// TestMappingsSection_ValidateLeavesAMissingSourceToTheImport covers a file that brings the source along with its mappings.
func TestMappingsSection_ValidateLeavesAMissingSourceToTheImport(t *testing.T) {
	t.Parallel()
	section := NewMappingsSection(newMappingsSvc(t), &fakeSources{}, rules)
	raw, err := json.Marshal(newItemsPayload([]mappingItem{{Pattern: "a.b", MessageType: "T", SourceName: "imported first"}}))
	require.NoError(t, err)

	rep, err := section.Validate(t.Context(), raw, entities.WorkspaceStrategyReplace)
	require.NoError(t, err)
	assert.Equal(t, int32(1), rep.Created)

	_, err = section.Import(t.Context(), raw, entities.WorkspaceStrategyReplace)
	require.ErrorIs(t, err, errs.ErrInvalidRequest)
}

func TestProtoSourcesSection_RefusesABadFileBeforeChangingAnything(t *testing.T) {
	t.Parallel()
	ok := protoSourceItem{Name: "ok", SourceType: "local"}
	tests := map[string]struct {
		items []protoSourceItem
		want  error
	}{
		"a malformed source": {items: []protoSourceItem{ok, {Name: "bad"}}, want: errs.ErrInvalidRequest},
		"a name used twice":  {items: []protoSourceItem{ok, ok}, want: errs.ErrProtoSourceNameAlreadyInUse},
		"an unusable upload": {
			items: []protoSourceItem{ok, {Name: "up", SourceType: "upload", Upload: &uploadItem{DescriptorSet: []byte("broken")}}},
			want:  errs.ErrInvalidRequest,
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			svc := &fakeSources{items: entities.ProtoSources{namedSource("1", "old")}}
			section := NewProtoSourcesSection(svc, rules)
			raw, err := json.Marshal(newItemsPayload(tt.items))
			require.NoError(t, err)

			_, err = section.Validate(t.Context(), raw, entities.WorkspaceStrategyReplace)
			require.ErrorIs(t, err, tt.want)
			_, err = section.Import(t.Context(), raw, entities.WorkspaceStrategyReplace)
			require.ErrorIs(t, err, tt.want)
			assert.False(t, svc.replaced)
			assert.Empty(t, svc.created)
		})
	}
}

// --- templates section roundtrip ---

func TestTemplatesSection_Roundtrip(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	src := templatesService.New(templatessqlite.New(storagetest.Open(t)))
	_, err := src.Create(ctx, &entities.MessageTemplateCreate{Name: "t1", Subject: "a.b", Data: "{}"})
	require.NoError(t, err)

	raw, err := NewTemplatesSection(src, rules).Export(ctx)
	require.NoError(t, err)
	assert.Contains(t, string(raw), "t1")

	dst := templatesService.New(templatessqlite.New(storagetest.Open(t)))
	res, err := NewTemplatesSection(dst, rules).Import(ctx, raw, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, int32(1), res.Created)

	listed, err := dst.List(ctx, &entities.MessageTemplatesList{Limit: new(int64(100))})
	require.NoError(t, err)
	require.Len(t, listed.Items, 1)
	assert.Equal(t, "t1", listed.Items[0].Name)
}

func TestTemplatesSection_ExportsMoreThanOnePage(t *testing.T) {
	t.Parallel()
	db := storagetest.Open(t)
	store := templatessqlite.New(db)
	const count = entities.MaxListLimit + 1
	require.NoError(t, db.WithTransaction(t.Context(), func(ctx context.Context) error {
		for range count {
			if err := store.Save(ctx, entities.MessageTemplateNew()); err != nil {
				return err
			}
		}
		return nil
	}))
	section := NewTemplatesSection(templatesService.New(store), rules)

	raw, err := section.Export(t.Context())
	require.NoError(t, err)
	items, err := decodeItems[templateItem](raw)
	require.NoError(t, err)
	assert.Len(t, items, int(count))
	info, err := section.Describe(t.Context())
	require.NoError(t, err)
	assert.Equal(t, int32(count), info.Count)
}

// --- settings section roundtrip ---

func TestSettingsSection_Roundtrip(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	src := settingsService.New(settingssqlite.New(storagetest.Open(t)))
	_, err := src.Update(ctx, &entities.UserSettingsUpdate{
		Behavior: &entities.BehaviorSettings{ConfirmDeleteMessage: new(false)},
	})
	require.NoError(t, err)

	raw, err := NewSettingsSection(src, rules).Export(ctx)
	require.NoError(t, err)

	dst := settingsService.New(settingssqlite.New(storagetest.Open(t)))
	res, err := NewSettingsSection(dst, rules).Import(ctx, raw, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, int32(1), res.Updated)

	got, err := dst.Get(ctx)
	require.NoError(t, err)
	require.NotNil(t, got.Behavior)
	require.NotNil(t, got.Behavior.ConfirmDeleteMessage)
	assert.False(t, *got.Behavior.ConfirmDeleteMessage)
}

func TestNewcomers(t *testing.T) {
	t.Parallel()
	existing := map[string]struct{}{"a": {}, "b": {}}
	itself := func(name string) string { return name }

	create, conflicts := newcomers([]string{"a", "x"}, itself, existing, entities.WorkspaceStrategyMerge)
	assert.Equal(t, []string{"x"}, create)
	assert.Equal(t, []string{"a"}, conflicts)

	create, conflicts = newcomers([]string{"a", "x"}, itself, existing, entities.WorkspaceStrategyReplace)
	assert.Equal(t, []string{"a", "x"}, create)
	assert.Equal(t, []string{"a"}, conflicts)
}

// TestMappingsResolveSourceID checks that the name of a source wins over its id, which another machine has given it.
func TestMappingsResolveSourceID(t *testing.T) {
	t.Parallel()
	s := &MappingsSection{}
	nameToID := map[string]string{"prod-src": "local-id-123"}

	// Name resolves locally → use the LOCAL id, not the file's remote id.
	assert.Equal(t, "local-id-123",
		s.resolveSourceID(mappingItem{SourceName: "prod-src", SourceID: "old-remote-id"}, nameToID))
	// Name present but unknown locally → fall back to the file's raw id.
	assert.Equal(t, "old-remote-id",
		s.resolveSourceID(mappingItem{SourceName: "missing", SourceID: "old-remote-id"}, nameToID))
	// A mapping of a deleted source has only the id.
	assert.Equal(t, "raw-id",
		s.resolveSourceID(mappingItem{SourceID: "raw-id"}, nameToID))
}

// TestConnectionsExport_KeepsNonSecretConfig checks that the connection, reconnect and ping settings go into the file.
func TestConnectionsExport_KeepsNonSecretConfig(t *testing.T) {
	t.Parallel()
	conn := &entities.SavedConnection{
		Name: "tuned",
		URLs: []string{"nats://h:4222"},
		Auth: &entities.AuthConfig{Method: entities.AuthMethodToken, Token: new("tok-secret")},
		Connection: &entities.ConnectionConfig{
			ConnectionName: new("my-client"),
			NoEcho:         true,
		},
		Reconnect: &entities.ReconnectConfig{MaxReconnects: new(int32(7))},
		Ping:      &entities.PingConfig{MaxPingsOutstanding: new(int32(3))},
	}
	item := redactConnection(conn)
	require.NotNil(t, item.Connection)
	assert.Equal(t, "my-client", *item.Connection.ConnectionName)
	assert.True(t, item.Connection.NoEcho)
	require.NotNil(t, item.Reconnect)
	assert.Equal(t, int32(7), *item.Reconnect.MaxReconnects)
	require.NotNil(t, item.Ping)
	assert.Equal(t, int32(3), *item.Ping.MaxPingsOutstanding)

	payload, err := json.Marshal(newItemsPayload([]connectionItem{item}))
	require.NoError(t, err)
	assertNoSecrets(t, payload, "tok-secret")
}

func TestConnectionsExport_KeepsReadOnlyAndLabel(t *testing.T) {
	t.Parallel()
	item := redactConnection(&entities.SavedConnection{
		Name:     "prod",
		URLs:     []string{"nats://h:4222"},
		ReadOnly: true,
		Label:    &entities.ConnectionLabel{Text: "PROD", Color: entities.LabelColorRed},
	})

	create := convert.Convert(item, &entities.SavedConnectionCreate{})
	assert.True(t, create.ReadOnly)
	require.NotNil(t, create.Label)
	assert.Equal(t, entities.ConnectionLabel{Text: "PROD", Color: entities.LabelColorRed}, *create.Label)
}

// TestRedactConnection_ConverterRoundTrip pins what the converter actually
// copies. Structural redaction only holds if the non-secret fields survive and
// the secret ones do not, and a silent field-name mismatch would break either
// half without failing to compile.
func TestRedactConnection_ConverterRoundTrip(t *testing.T) {
	t.Parallel()

	conn := &entities.SavedConnection{
		Name:        "full",
		Description: new("desc"),
		URLs:        []string{"nats://bob:url-secret@h1:4222", "nats://h2:4222"},
		Auth: &entities.AuthConfig{
			Method:      entities.AuthMethodUserPass,
			Username:    new("bob"),
			Password:    new("pw-secret"),
			Token:       new("tok-secret"),
			NkeySeed:    new("seed-secret"),
			Credentials: new("creds-secret"),
			JWT:         new("jwt-secret"),
		},
		TLS: &entities.TlsConfig{
			CaCert:     new("ca-public"),
			ClientCert: new("clientcert-secret"),
			ClientKey:  new("clientkey-secret"),
			SkipVerify: true,
			TlsFirst:   true,
		},
	}

	item := redactConnection(conn)

	assert.Equal(t, "full", item.Name)
	require.NotNil(t, item.Description)
	assert.Equal(t, "desc", *item.Description)

	require.NotNil(t, item.Auth, "auth projection must be populated")
	assert.Equal(t, entities.AuthMethodUserPass, item.Auth.Method)
	require.NotNil(t, item.Auth.Username)
	assert.Equal(t, "bob", *item.Auth.Username)

	require.NotNil(t, item.TLS, "tls projection must be populated")
	require.NotNil(t, item.TLS.CaCert)
	assert.Equal(t, "ca-public", *item.TLS.CaCert)
	assert.True(t, item.TLS.SkipVerify)
	assert.True(t, item.TLS.TlsFirst)

	assert.Equal(t, []string{"nats://h1:4222", "nats://h2:4222"}, item.URLs)

	payload, err := json.Marshal(newItemsPayload([]connectionItem{item}))
	require.NoError(t, err)
	assertNoSecrets(t, payload,
		"url-secret", "pw-secret", "tok-secret", "seed-secret",
		"creds-secret", "jwt-secret", "clientcert-secret", "clientkey-secret")

	// Import side: the same shape must rebuild the create DTO without inventing
	// credentials the export never carried.
	create := convert.Convert(item, &entities.SavedConnectionCreate{})
	assert.Equal(t, "full", create.Name)
	assert.Equal(t, []string{"nats://h1:4222", "nats://h2:4222"}, create.URLs)
	require.NotNil(t, create.Auth)
	assert.Equal(t, entities.AuthMethodUserPass, create.Auth.Method)
	require.NotNil(t, create.Auth.Username)
	assert.Equal(t, "bob", *create.Auth.Username)
	assert.Nil(t, create.Auth.Password)
	assert.Nil(t, create.Auth.Token)
	assert.Nil(t, create.Auth.NkeySeed)
	assert.Nil(t, create.Auth.Credentials)
	assert.Nil(t, create.Auth.JWT)
	require.NotNil(t, create.TLS)
	assert.Nil(t, create.TLS.ClientCert)
	assert.Nil(t, create.TLS.ClientKey)
	assert.True(t, create.TLS.SkipVerify)
}

func TestRedactConnection_NoAuthOrTLS(t *testing.T) {
	t.Parallel()

	item := redactConnection(&entities.SavedConnection{
		Name: "bare",
		URLs: []string{"nats://h:4222"},
	})

	assert.Nil(t, item.Auth)
	assert.Nil(t, item.TLS)
	assert.Nil(t, convert.Convert(item, &entities.SavedConnectionCreate{}).Auth)
}

type fakeConnections struct {
	connectionssvc.Service
	saved    entities.SavedConnections
	created  []*entities.SavedConnectionCreate
	replaced bool
}

func (f *fakeConnections) ListAll(context.Context) (entities.SavedConnections, error) {
	return f.saved, nil
}

func (f *fakeConnections) CreateAll(_ context.Context, in []*entities.SavedConnectionCreate) error {
	f.created = in
	return nil
}

func (f *fakeConnections) ReplaceAll(ctx context.Context, in []*entities.SavedConnectionCreate) error {
	f.replaced = true
	return f.CreateAll(ctx, in)
}

func (f *fakeConnections) ValidateCreate(in *entities.SavedConnectionCreate) error {
	_, _, err := natsutil.SplitCredentials(in.URLs)
	return err
}

func TestConnectionsSection_RefusesABadFileBeforeChangingAnything(t *testing.T) {
	t.Parallel()
	tests := map[string]struct {
		items []connectionItem
		want  error
	}{
		"a connection the service refuses": {
			items: []connectionItem{{Name: "ok", URLs: []string{"nats://h:4222"}}, {Name: "bad", URLs: []string{"nats://a@h:4222", "nats://b@h:4222"}}},
			want:  errs.ErrConnectionURLCredentialsMixed,
		},
		"a name used twice": {
			items: []connectionItem{{Name: "dup", URLs: []string{"nats://h:4222"}}, {Name: "dup", URLs: []string{"nats://g:4222"}}},
			want:  errs.ErrConnectionNameAlreadyInUse,
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			svc := &fakeConnections{saved: entities.SavedConnections{entities.SavedConnectionNew(func(c *entities.SavedConnection) { c.Name = "old" })}}
			section := NewConnectionsSection(svc, rules)
			raw, err := json.Marshal(newItemsPayload(tt.items))
			require.NoError(t, err)

			_, err = section.Validate(t.Context(), raw, entities.WorkspaceStrategyReplace)
			require.ErrorIs(t, err, tt.want)
			_, err = section.Import(t.Context(), raw, entities.WorkspaceStrategyReplace)
			require.ErrorIs(t, err, tt.want)
			assert.False(t, svc.replaced)
			assert.Empty(t, svc.created)
		})
	}
}

func TestProtoSourcesSection_ImportPassesEveryField(t *testing.T) {
	t.Parallel()
	src := &entities.ProtoSource{
		Name: "local-src", SourceType: entities.SourceTypeLocal, LocalPath: new("/srv/proto"), WatcherEnabled: true,
		ImportRoots: []string{"a", "b"}, ExcludePrefixes: []string{"vendor/"}, Token: new("secret"),
	}
	payload, err := json.Marshal(newItemsPayload([]protoSourceItem{redactProtoSource(src)}))
	require.NoError(t, err)
	assertNoSecrets(t, payload, "secret")

	fake := &fakeSources{selected: map[string]string{}}
	_, err = NewProtoSourcesSection(fake, rules).Import(t.Context(), payload, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	require.Len(t, fake.created, 1)
	got := fake.created[0]
	assert.Equal(t, "local-src", got.Name)
	assert.Equal(t, entities.SourceTypeLocal, got.SourceType)
	assert.Equal(t, "/srv/proto", *got.LocalPath)
	require.NotNil(t, got.WatcherEnabled)
	assert.True(t, *got.WatcherEnabled)
	assert.Equal(t, []string{"a", "b"}, got.ImportRoots)
	assert.Equal(t, []string{"vendor/"}, got.ExcludePrefixes)
	assert.Nil(t, got.Token)

	off := redactProtoSource(&entities.ProtoSource{Name: "n", SourceType: entities.SourceTypeGit})
	assert.Empty(t, off.Ref)
	assert.False(t, off.WatcherEnabled)
}

func TestMappingsSection_ExportOmitsNoneFraming(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	src := newMappingsSvc(t)
	_, err := src.Create(ctx, &entities.SubjectMappingCreate{Pattern: "a.*", MessageType: "pkg.A", SourceID: "s1"})
	require.NoError(t, err)

	raw, err := NewMappingsSection(src, nil, rules).Export(ctx)
	require.NoError(t, err)
	assert.NotContains(t, string(raw), "framing")
}

func TestTemplatesSection_ImportKeepsHeadersAndWildcards(t *testing.T) {
	t.Parallel()
	ctx := t.Context()
	newSvc := func() *templatesService.Service {
		return templatesService.New(templatessqlite.New(storagetest.Open(t)))
	}
	src := newSvc()
	_, err := src.Create(ctx, &entities.MessageTemplateCreate{
		Name: "t1", Subject: "a.*.>", MessageType: "pkg.T", Data: "{}",
		Headers: map[string]string{"H": "1"}, Wildcards: []string{"x", "y"},
	})
	require.NoError(t, err)
	raw, err := NewTemplatesSection(src, rules).Export(ctx)
	require.NoError(t, err)

	dst := newSvc()
	_, err = dst.Create(ctx, &entities.MessageTemplateCreate{Name: "t1", Subject: "old", Data: "old", Headers: map[string]string{"Z": "9"}})
	require.NoError(t, err)
	res, err := NewTemplatesSection(dst, rules).Import(ctx, raw, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, int32(1), res.Updated)

	listed, err := dst.List(ctx, &entities.MessageTemplatesList{Limit: new(int64(100))})
	require.NoError(t, err)
	require.Len(t, listed.Items, 1)
	got := listed.Items[0]
	assert.Equal(t, "a.*.>", got.Subject)
	assert.Equal(t, "pkg.T", got.MessageType)
	assert.Equal(t, "{}", got.Data)
	assert.Equal(t, map[string]string{"H": "1"}, got.Headers)
	assert.Equal(t, []string{"x", "y"}, got.Wildcards)

	fresh := newSvc()
	_, err = NewTemplatesSection(fresh, rules).Import(ctx, raw, entities.WorkspaceStrategyReplace)
	require.NoError(t, err)
	listed, err = fresh.List(ctx, &entities.MessageTemplatesList{Limit: new(int64(100))})
	require.NoError(t, err)
	require.Len(t, listed.Items, 1)
	assert.Equal(t, map[string]string{"H": "1"}, listed.Items[0].Headers)
	assert.Equal(t, []string{"x", "y"}, listed.Items[0].Wildcards)
}

// TestSections_RefuseNothing checks that a section without content does not read as an empty one, which would delete
// everything on replace.
func TestSections_RefuseNothing(t *testing.T) {
	t.Parallel()
	sections := map[string]workspacesvc.Section{
		"connections":   NewConnectionsSection(&fakeConnections{}, rules),
		"proto_sources": NewProtoSourcesSection(&fakeSources{}, rules),
		"mappings":      NewMappingsSection(newMappingsSvc(t), nil, rules),
		"templates":     NewTemplatesSection(templatesService.New(templatessqlite.New(storagetest.Open(t))), rules),
		"settings":      NewSettingsSection(settingsService.New(settingssqlite.New(storagetest.Open(t))), rules),
	}
	for name, section := range sections {
		for _, raw := range []string{`null`, `{}`, `[]`, `{"items":[]}`, `{"version":1}`, `{"version":1,"items":{}}`, `{"version":0}`, `{"version":2,"items":[]}`} {
			if name == "settings" && strings.HasPrefix(raw, `{"version":1`) {
				continue // settings are one object, and a file may leave it out
			}
			_, err := section.Validate(t.Context(), json.RawMessage(raw), entities.WorkspaceStrategyReplace)
			require.ErrorIs(t, err, errs.ErrWorkspaceSectionInvalid, "%s %s", name, raw)
			_, err = section.Import(t.Context(), json.RawMessage(raw), entities.WorkspaceStrategyReplace)
			require.ErrorIs(t, err, errs.ErrWorkspaceSectionInvalid, "%s %s", name, raw)
		}
	}
}

// TestSections_ReadANullListAsEmpty reads the files of natscope 0.12, which writes "items": null for a section without
// entries.
func TestSections_ReadANullListAsEmpty(t *testing.T) {
	t.Parallel()
	for name, section := range map[string]workspacesvc.Section{
		"connections":   NewConnectionsSection(&fakeConnections{}, rules),
		"proto_sources": NewProtoSourcesSection(&fakeSources{}, rules),
		"mappings":      NewMappingsSection(newMappingsSvc(t), nil, rules),
		"templates":     NewTemplatesSection(templatesService.New(templatessqlite.New(storagetest.Open(t))), rules),
	} {
		raw := json.RawMessage(`{"version":1,"items":null}`)
		report, err := section.Validate(t.Context(), raw, entities.WorkspaceStrategyMerge)
		require.NoError(t, err, name)
		assert.Zero(t, report.Created+report.Updated+report.Deleted, name)
		_, err = section.Import(t.Context(), raw, entities.WorkspaceStrategyMerge)
		require.NoError(t, err, name)
	}
}

// TestSections_ApplyTheRulesOfTheAPI imports items that the API would refuse to create.
func TestSections_ApplyTheRulesOfTheAPI(t *testing.T) {
	t.Parallel()
	long := strings.Repeat("x", 10_000)
	tests := map[string]struct {
		section workspacesvc.Section
		items   any
	}{
		"connections": {
			section: NewConnectionsSection(&fakeConnections{}, rules),
			items:   []connectionItem{{Name: long, URLs: []string{"nats://h:4222"}}},
		},
		"proto_sources": {
			section: NewProtoSourcesSection(&fakeSources{}, rules),
			items:   []protoSourceItem{{Name: long, SourceType: "upload"}},
		},
		"mappings": {
			section: NewMappingsSection(newMappingsSvc(t), nil, rules),
			items:   []mappingItem{{Pattern: "", MessageType: "T", SourceID: "s"}},
		},
		"templates": {
			section: NewTemplatesSection(templatesService.New(templatessqlite.New(storagetest.Open(t))), rules),
			items:   []templateItem{{Name: "", Subject: "a"}},
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			raw, err := json.Marshal(map[string]any{"version": sectionVersion, "items": tt.items})
			require.NoError(t, err)
			_, err = tt.section.Validate(t.Context(), raw, entities.WorkspaceStrategyMerge)
			require.ErrorIs(t, err, errs.ErrInvalidRequest)
			_, err = tt.section.Import(t.Context(), raw, entities.WorkspaceStrategyMerge)
			require.ErrorIs(t, err, errs.ErrInvalidRequest)
		})
	}
}

func TestConnectionsSection_Import(t *testing.T) {
	t.Parallel()
	raw, err := json.Marshal(newItemsPayload([]connectionItem{
		{Name: " old ", URLs: []string{"nats://h:4222"}}, {Name: "new", URLs: []string{"nats://h:4222"}},
	}))
	require.NoError(t, err)

	tests := map[entities.WorkspaceStrategy]struct {
		created []string
		deleted int32
	}{
		entities.WorkspaceStrategyMerge:   {created: []string{"new"}},
		entities.WorkspaceStrategyReplace: {created: []string{"old", "new"}, deleted: 1},
	}
	for strategy, tt := range tests {
		t.Run(string(strategy), func(t *testing.T) {
			t.Parallel()
			svc := &fakeConnections{saved: entities.SavedConnections{entities.SavedConnectionNew(func(c *entities.SavedConnection) { c.Name = "old" })}}
			section := NewConnectionsSection(svc, rules)

			report, err := section.Validate(t.Context(), raw, strategy)
			require.NoError(t, err)
			assert.Equal(t, []string{"old"}, report.Conflicts)
			result, err := section.Import(t.Context(), raw, strategy)
			require.NoError(t, err)

			var created []string
			for _, in := range svc.created {
				created = append(created, in.Name)
			}
			assert.Equal(t, tt.created, created)
			assert.Equal(t, strategy == entities.WorkspaceStrategyReplace, svc.replaced)
			assert.Equal(t, [2]int32{int32(len(tt.created)), tt.deleted}, [2]int32{report.Created, report.Deleted})
			assert.Equal(t, [2]int32{int32(len(tt.created)), tt.deleted}, [2]int32{result.Created, result.Deleted})
		})
	}
}

// TestProtoSourcesSection_RestoresLocalSources checks which directories the import compiles: a watched one compiles on
// its own, and a disabled source decodes nothing.
func TestProtoSourcesSection_RestoresLocalSources(t *testing.T) {
	t.Parallel()
	local := func(name string, enabled, watched bool) *entities.ProtoSource {
		return entities.ProtoSourceNew(func(s *entities.ProtoSource) {
			s.Name, s.SourceType, s.LocalPath = name, entities.SourceTypeLocal, new("/srv/"+name)
			s.Enabled, s.WatcherEnabled = enabled, watched
		})
	}
	exporter := &fakeSources{items: entities.ProtoSources{local("plain", true, false), local("watched", true, true), local("off", false, false)}}
	raw, err := NewProtoSourcesSection(exporter, rules).Export(t.Context())
	require.NoError(t, err)

	importer := &fakeSources{}
	result, err := NewProtoSourcesSection(importer, rules).Import(t.Context(), raw, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)

	require.Len(t, importer.created, 3)
	assert.False(t, importer.created[0].Disabled)
	assert.True(t, importer.created[2].Disabled)
	assert.Len(t, importer.refreshed, 1)
	assert.Equal(t, []string{`source "plain": the schema does not compile`}, result.Warnings)
	assert.False(t, importer.replaced)

	importer.items = entities.ProtoSources{local("old", true, false)}
	result, err = NewProtoSourcesSection(importer, rules).Import(t.Context(), raw, entities.WorkspaceStrategyReplace)
	require.NoError(t, err)
	assert.True(t, importer.replaced)
	assert.Equal(t, [2]int32{3, 1}, [2]int32{result.Created, result.Deleted})
}

// TestProtoSourcesSection_KeepsTheGitUser checks that the user of a repository does not come back as a token.
func TestProtoSourcesSection_KeepsTheGitUser(t *testing.T) {
	t.Parallel()
	tests := map[string][2]string{
		"https://ann@example.com/shop.git": {"https://example.com/shop.git", "ann"},
		"https://example.com/shop.git":     {"https://example.com/shop.git", ""},
		"git@example.com:shop.git":         {"git@example.com:shop.git", ""},
		"ssh://git@example.com/shop.git":   {"ssh://git@example.com/shop.git", ""},
	}
	for repository, want := range tests {
		exporter := &fakeSources{items: entities.ProtoSources{entities.ProtoSourceNew(func(s *entities.ProtoSource) {
			s.Name, s.SourceType, s.Repository, s.Token = "shop", entities.SourceTypeGit, repository, new("token")
		})}}
		raw, err := NewProtoSourcesSection(exporter, rules).Export(t.Context())
		require.NoError(t, err)

		importer := &fakeSources{}
		_, err = NewProtoSourcesSection(importer, rules).Import(t.Context(), raw, entities.WorkspaceStrategyMerge)
		require.NoError(t, err)
		require.Len(t, importer.created, 1)
		assert.Equal(t, want, [2]string{importer.created[0].Repository, importer.created[0].Username}, repository)
	}
}

// TestTemplatesSection_PairsRepeatedNames merges a file with one name three times into a workspace that has it twice.
func TestTemplatesSection_PairsRepeatedNames(t *testing.T) {
	t.Parallel()
	svc := templatesService.New(templatessqlite.New(storagetest.Open(t)))
	for _, data := range []string{"old 1", "old 2"} {
		_, err := svc.Create(t.Context(), &entities.MessageTemplateCreate{Name: "same", Subject: "s", Data: data})
		require.NoError(t, err)
	}
	raw, err := json.Marshal(newItemsPayload([]templateItem{
		{Name: "same", Subject: "s", Data: "1"}, {Name: "same ", Subject: "s", Data: "2"}, {Name: "same", Subject: "s", Data: "3"},
	}))
	require.NoError(t, err)
	section := NewTemplatesSection(svc, rules)

	report, err := section.Validate(t.Context(), raw, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, [2]int32{1, 2}, [2]int32{report.Created, report.Updated})
	result, err := section.Import(t.Context(), raw, entities.WorkspaceStrategyMerge)
	require.NoError(t, err)
	assert.Equal(t, [2]int32{1, 2}, [2]int32{result.Created, result.Updated})

	all, err := svc.ListAll(t.Context())
	require.NoError(t, err)
	var data []string
	for _, template := range all {
		data = append(data, template.Data)
	}
	assert.ElementsMatch(t, []string{"1", "2", "3"}, data)

	result, err = section.Import(t.Context(), raw, entities.WorkspaceStrategyReplace)
	require.NoError(t, err)
	assert.Equal(t, [3]int32{3, 0, 3}, [3]int32{result.Created, result.Updated, result.Deleted})
}

// TestMappingsSection_ReplaceTakesPinsFromTheFile checks that a pin missing from the file does not outlive a replace.
func TestMappingsSection_ReplaceTakesPinsFromTheFile(t *testing.T) {
	t.Parallel()
	raw, err := json.Marshal(newItemsPayload([]mappingItem{{Pattern: "a", MessageType: "T", SourceID: "s"}}))
	require.NoError(t, err)

	for strategy, want := range map[entities.WorkspaceStrategy]*string{
		entities.WorkspaceStrategyMerge: new("pin"), entities.WorkspaceStrategyReplace: nil,
	} {
		svc := newMappingsSvc(t)
		_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{Pattern: "a", MessageType: "T", SourceID: "s", PinnedFingerprint: new("pin")})
		require.NoError(t, err)
		_, err = NewMappingsSection(svc, nil, rules).Import(t.Context(), raw, strategy)
		require.NoError(t, err)
		all, err := svc.ListAll(t.Context())
		require.NoError(t, err)
		require.Len(t, all, 1)
		assert.Equal(t, want, all[0].PinnedFingerprint, strategy)
	}
}

// TestMappingsSection_ReplaceFollowsTheOrderOfTheFile replaces mappings with a file that has them the other way round.
func TestMappingsSection_ReplaceFollowsTheOrderOfTheFile(t *testing.T) {
	t.Parallel()
	svc := newMappingsSvc(t)
	for _, pattern := range []string{"a", "b"} {
		_, err := svc.Create(t.Context(), &entities.SubjectMappingCreate{Pattern: pattern, MessageType: "T", SourceID: "s"})
		require.NoError(t, err)
	}
	raw, err := json.Marshal(newItemsPayload([]mappingItem{
		{Pattern: "new", MessageType: "T", SourceID: "s"}, {Pattern: "b", MessageType: "T", SourceID: "s"}, {Pattern: "a", MessageType: "T", SourceID: "s"},
	}))
	require.NoError(t, err)

	result, err := NewMappingsSection(svc, nil, rules).Import(t.Context(), raw, entities.WorkspaceStrategyReplace)
	require.NoError(t, err)
	assert.Equal(t, [2]int32{3, 2}, [2]int32{result.Created, result.Deleted})
	assert.Equal(t, []string{"new T s", "b T s", "a T s"}, mappingKeys(t, svc))
}

// TestSettingsSection_ReplaceResetsTheRest checks that settings the file does not mention stay on merge alone.
func TestSettingsSection_ReplaceResetsTheRest(t *testing.T) {
	t.Parallel()
	raw := json.RawMessage(`{"version":1,"settings":{"Behavior":{"ConfirmDeleteMessage":false}}}`)

	for strategy, kept := range map[entities.WorkspaceStrategy]bool{entities.WorkspaceStrategyMerge: true, entities.WorkspaceStrategyReplace: false} {
		svc := settingsService.New(settingssqlite.New(storagetest.Open(t)))
		_, err := svc.Update(t.Context(), &entities.UserSettingsUpdate{Behavior: &entities.BehaviorSettings{ConfirmDeleteObject: new(false)}})
		require.NoError(t, err)
		_, err = NewSettingsSection(svc, rules).Import(t.Context(), raw, strategy)
		require.NoError(t, err)
		got, err := svc.Get(t.Context())
		require.NoError(t, err)
		assert.Equal(t, new(false), got.Behavior.ConfirmDeleteMessage, strategy)
		assert.Equal(t, kept, got.Behavior.ConfirmDeleteObject != nil, strategy)
	}
}
