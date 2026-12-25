// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package sections

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/sqlitedb"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"
	"github.com/dmit-4884/natscope/internal/transports/grpc/importrules"

	connectionsService "github.com/dmit-4884/natscope/internal/services/connections/connections"
	fwsvc "github.com/dmit-4884/natscope/internal/services/filewatcher"
	gitfetchersvc "github.com/dmit-4884/natscope/internal/services/gitfetcher"
	mappingsService "github.com/dmit-4884/natscope/internal/services/mappings/mappings"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protoService "github.com/dmit-4884/natscope/internal/services/proto/proto"
	settingsService "github.com/dmit-4884/natscope/internal/services/settings/settings"
	templatesService "github.com/dmit-4884/natscope/internal/services/templates/templates"
	workspacesvc "github.com/dmit-4884/natscope/internal/services/workspace"
	workspaceService "github.com/dmit-4884/natscope/internal/services/workspace/workspace"
	connectionssqlite "github.com/dmit-4884/natscope/internal/storages/connections/sqlite"
	layoutssqlite "github.com/dmit-4884/natscope/internal/storages/layouts/sqlite"
	mappingssqlite "github.com/dmit-4884/natscope/internal/storages/mappings/sqlite"
	conflictssqlite "github.com/dmit-4884/natscope/internal/storages/proto/conflicts/sqlite"
	descriptorssqlite "github.com/dmit-4884/natscope/internal/storages/proto/descriptors/sqlite"
	filesetssqlite "github.com/dmit-4884/natscope/internal/storages/proto/filesets/sqlite"
	sourcessqlite "github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite"
	settingssqlite "github.com/dmit-4884/natscope/internal/storages/settings/sqlite"
	templatessqlite "github.com/dmit-4884/natscope/internal/storages/templates/sqlite"
)

const (
	merge   = entities.WorkspaceStrategyMerge
	replace = entities.WorkspaceStrategyReplace

	orderV1 = "syntax = \"proto3\"; package shop; message Order { string id = 1; }"
	orderV2 = "syntax = \"proto3\"; package shop; message Order { string id = 1; int64 total = 2; }"
)

var strategies = []entities.WorkspaceStrategy{merge, replace}

// pool records which connections to NATS were closed.
type pool struct {
	natssvc.ConnectionManager
	closed []string
}

func (p *pool) DisconnectFromPool(id string) { p.closed = append(p.closed, id) }

// git is a server with one repository, whose branch main holds orderV2.
type git struct{ gitfetchersvc.Service }

func (git) ResolveRef(_ context.Context, _, ref string) (entities.ProtoRef, error) {
	if ref != "refs/heads/main" {
		return entities.ProtoRef{}, errs.ErrProtoRefNotFound
	}
	return entities.ProtoRef{Name: "main", Kind: entities.RefKindBranch, Revision: "abc"}, nil
}

func (git) Fetch(context.Context, string, entities.ProtoRef) (*gitfetchersvc.FetchResult, error) {
	return &gitfetchersvc.FetchResult{Revision: "abc", Files: []entities.ProtoFileEntry{{Path: "shop.proto", Content: orderV2}}}, nil
}

type noWatcher struct{ fwsvc.Service }

func (noWatcher) Watch(string, string) error       { return nil }
func (noWatcher) Unwatch(string)                   {}
func (noWatcher) SetCallback(fwsvc.ChangeCallback) {}

// workspace is a natscope of its own with all sections.
type workspace struct {
	t           *testing.T
	db          *sqlitedb.DB
	vault       *storagetest.MemoryVault
	pool        *pool
	connections *connectionsService.Service
	sources     *protoService.Service
	descriptors *descriptorssqlite.Storage
	mappings    *mappingsService.Service
	templates   *templatesService.Service
	settings    *settingsService.Service
	workspacesvc.Service
}

func newWorkspace(t *testing.T, more ...workspacesvc.Section) *workspace {
	t.Helper()
	db, vault, natsPool := storagetest.Open(t), storagetest.NewVault(), &pool{}
	w := &workspace{t: t, db: db, vault: vault, pool: natsPool, descriptors: descriptorssqlite.New(db)}
	w.connections = connectionsService.New(connectionssqlite.New(db, vault), layoutssqlite.New(db), natsPool, false)
	w.mappings = mappingsService.New(mappingssqlite.New(db))
	w.sources = protoService.New(sourcessqlite.New(db, vault), filesetssqlite.New(db), w.descriptors, conflictssqlite.New(db),
		git{}, nil, w.mappings, noWatcher{})
	w.templates = templatesService.New(templatessqlite.New(db))
	w.settings = settingsService.New(settingssqlite.New(db))
	rules := importrules.New()
	w.Service = workspaceService.New(append([]workspacesvc.Section{
		NewConnectionsSection(w.connections, rules),
		NewProtoSourcesSection(w.sources, rules),
		NewMappingsSection(w.mappings, w.sources, rules),
		NewTemplatesSection(w.templates, rules),
		NewSettingsSection(w.settings, rules),
	}, more...), db)
	return w
}

func (w *workspace) connect(in *entities.SavedConnectionCreate) *entities.SavedConnection {
	w.t.Helper()
	c, err := w.connections.Create(w.t.Context(), in)
	require.NoError(w.t, err)
	return c
}

func (w *workspace) upload(source *entities.ProtoSource, content string) *entities.ProtoSource {
	w.t.Helper()
	updated, outcome, err := w.sources.UploadSchema(w.t.Context(), source.Id,
		entities.SchemaUpload{Files: []entities.ProtoFileEntry{{Path: "shop.proto", Content: content}}})
	require.NoError(w.t, err)
	require.True(w.t, outcome.Valid)
	return updated
}

func (w *workspace) source(in *entities.ProtoSourceCreate) *entities.ProtoSource {
	w.t.Helper()
	source, err := w.sources.CreateSource(w.t.Context(), in)
	require.NoError(w.t, err)
	return source
}

func (w *workspace) uploadSource(name string) *entities.ProtoSource {
	return w.source(&entities.ProtoSourceCreate{Name: name, SourceType: entities.SourceTypeUpload})
}

func (w *workspace) mapTo(pattern, messageType, sourceID string, pin *string) *entities.SubjectMapping {
	w.t.Helper()
	m, err := w.mappings.Create(w.t.Context(), &entities.SubjectMappingCreate{
		Pattern: pattern, MessageType: messageType, SourceID: sourceID, PinnedFingerprint: pin,
	})
	require.NoError(w.t, err)
	return m
}

func (w *workspace) export() []byte {
	w.t.Helper()
	payload, err := w.Export(w.t.Context(), nil)
	require.NoError(w.t, err)
	return payload
}

// load previews and imports payload, checks that both say the same, and returns the reports by section.
func (w *workspace) load(payload []byte, strategy entities.WorkspaceStrategy) map[string]entities.WorkspaceSectionReport {
	w.t.Helper()
	in := entities.WorkspaceImport{Payload: payload, Strategy: strategy}
	preview, err := w.Validate(w.t.Context(), in)
	require.NoError(w.t, err)
	in.PlanID = preview.PlanID
	reports, err := w.Import(w.t.Context(), in)
	require.NoError(w.t, err)
	require.Len(w.t, reports, len(preview.Reports))
	out := make(map[string]entities.WorkspaceSectionReport, len(reports))
	for i, report := range reports {
		out[report.Key] = report
		report.Unfinished = nil
		assert.Equal(w.t, preview.Reports[i], report)
	}
	return out
}

// snapshot is all that is stored, secrets included.
func (w *workspace) snapshot() any {
	w.t.Helper()
	ctx := w.t.Context()
	connections, err := w.connections.ListAll(ctx)
	require.NoError(w.t, err)
	sources, err := w.sources.ListAllSources(ctx)
	require.NoError(w.t, err)
	mappings, err := w.mappings.ListAll(ctx)
	require.NoError(w.t, err)
	templates, err := w.templates.ListAll(ctx)
	require.NoError(w.t, err)
	settings, err := w.settings.Get(ctx)
	require.NoError(w.t, err)
	return []any{connections, sources, mappings, templates, *settings}
}

// file is a workspace file with items as the entries of the sections.
func file(t *testing.T, sections map[string]any) []byte {
	t.Helper()
	raw := make(map[string]json.RawMessage, len(sections))
	for key, items := range sections {
		data, err := json.Marshal(map[string]any{"version": sectionVersion, "items": items})
		require.NoError(t, err)
		raw[key] = data
	}
	payload, err := json.Marshal(entities.WorkspaceFile{Version: 1, Sections: raw})
	require.NoError(t, err)
	return payload
}

func item(name string, notes []entities.WorkspaceNote) string {
	for _, note := range notes {
		if note.Item == name {
			return note.Text
		}
	}
	return ""
}

// fill gives w one entry of every kind that is easy to lose: secrets, two versions of a schema and a pin.
func fill(w *workspace) (old, current *entities.ProtoSource) {
	w.connect(&entities.SavedConnectionCreate{
		Name: "password", URLs: []string{"nats://h:4222"},
		Auth: &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: new("ann"), Password: new("pw")},
	})
	w.connect(&entities.SavedConnectionCreate{
		Name: "certificate", URLs: []string{"tls://h:4222"},
		TLS: &entities.TlsConfig{CaCert: new("ca"), ClientCert: new("cert"), ClientKey: new("key")},
	})
	upload := w.uploadSource("shop")
	old = w.upload(upload, orderV1)
	current = w.upload(upload, orderV2)
	w.source(&entities.ProtoSourceCreate{Name: "git", SourceType: entities.SourceTypeGit, Repository: "https://ann@example.com/shop.git", Token: new("tok")})
	w.mapTo("pinned.>", "shop.Order", upload.Id, &old.ActiveSchema.Fingerprint)
	w.mapTo("orders.>", "shop.Order", upload.Id, nil)
	_, err := w.templates.Create(w.t.Context(), &entities.MessageTemplateCreate{
		Name: "order", Subject: "orders.*", Data: "{}", Headers: map[string][]string{"H": {"1"}, "Many": {"a", "b"}}, Wildcards: []string{"x"},
	})
	require.NoError(w.t, err)
	_, err = w.settings.Update(w.t.Context(), &entities.UserSettingsUpdate{Display: &entities.DisplaySettings{Density: new("compact")}})
	require.NoError(w.t, err)
	return old, current
}

// TestOwnExport_ChangesNothing imports what was just exported.
func TestOwnExport_ChangesNothing(t *testing.T) {
	t.Parallel()
	for _, strategy := range strategies {
		t.Run(string(strategy), func(t *testing.T) {
			t.Parallel()
			w := newWorkspace(t)
			fill(w)
			before, stored := w.snapshot(), w.vault.Sets()

			for key, report := range w.load(w.export(), strategy) {
				assert.NotEmpty(t, report.Unchanged, key)
				report.Key, report.Unchanged = "", nil
				assert.Equal(t, entities.WorkspaceSectionReport{}, report, key)
			}
			assert.Equal(t, before, w.snapshot())
			assert.ElementsMatch(t, stored, w.vault.Sets())
			assert.Empty(t, w.pool.closed, "live connections go on")
		})
	}
}

// TestAnotherMachine_DecodesTheSame moves everything into an empty natscope, older pinned schemas included.
func TestAnotherMachine_DecodesTheSame(t *testing.T) {
	t.Parallel()
	from, to := newWorkspace(t), newWorkspace(t)
	old, current := fill(from)

	reports := to.load(from.export(), merge)
	assert.Equal(t, []string{"password", "certificate"}, reports["connections"].Added)
	assert.Contains(t, item("password", reports["connections"].Warnings), "without its credentials")
	assert.Contains(t, item("certificate", reports["connections"].Warnings), "without its client certificate")
	assert.Equal(t, []string{"shop", "git"}, reports["proto_sources"].Added)
	assert.Contains(t, item("git", reports["proto_sources"].Warnings), "without a token")
	assert.Equal(t, []string{"pinned.>", "orders.>"}, reports["mappings"].Added)
	assert.Empty(t, reports["mappings"].Warnings)
	assert.Equal(t, []string{"Display.Density"}, reports["settings"].Added)

	sources, err := to.sources.ListAllSources(t.Context())
	require.NoError(t, err)
	assert.Equal(t, current.ActiveSchema.Fingerprint, sources[0].ActiveSchema.Fingerprint)
	assert.Equal(t, "https://ann@example.com/shop.git", sources[1].Repository)
	assert.Nil(t, sources[1].Token, "the user in the address does not come back as a token")
	_, err = to.descriptors.GetByFingerprint(t.Context(), sources[0].Id, old.ActiveSchema.Fingerprint)
	require.NoError(t, err, "the pinned version came along")
	assert.Equal(t, sources[0].Id, to.mappings.Resolver(t.Context()).Resolve("pinned.a").SourceID, "the mappings take effect")

	for key, report := range to.load(from.export(), replace) {
		assert.Empty(t, slices.Concat(report.Added, report.Changed, report.Deleted), key)
	}
}

func TestConnections_AreMatchedByName(t *testing.T) {
	t.Parallel()
	for _, strategy := range strategies {
		t.Run(string(strategy), func(t *testing.T) {
			t.Parallel()
			w := newWorkspace(t)
			login := func(user string) *entities.AuthConfig {
				return &entities.AuthConfig{Method: entities.AuthMethodUserPass, Username: &user, Password: new("pw " + user)}
			}
			urls := []string{"nats://h:4222", "nats://h2:4222"}
			saved := map[string]*entities.SavedConnection{}
			for _, name := range []string{"same", "described", "fewer servers", "moved", "another user", "missing"} {
				saved[name] = w.connect(&entities.SavedConnectionCreate{Name: name, URLs: urls, Auth: login("ann")})
			}
			ann, bob := &connAuthItem{Method: entities.AuthMethodUserPass, Username: new("ann")}, &connAuthItem{Method: entities.AuthMethodUserPass, Username: new("bob")}

			report := w.load(file(t, map[string]any{"connections": []connectionItem{
				{Name: " same ", URLs: urls, Auth: ann},
				{Name: "described", Description: new("text"), URLs: urls, Auth: ann},
				{Name: "fewer servers", URLs: urls[:1], Auth: ann},
				{Name: "moved", URLs: []string{"nats://evil:4222"}, Auth: ann},
				{Name: "another user", URLs: urls, Auth: bob},
				{Name: "new", URLs: urls},
			}}), strategy)["connections"]

			assert.Equal(t, []string{"new"}, report.Added)
			assert.Equal(t, []string{"described", "fewer servers", "moved", "another user"}, report.Changed)
			assert.Equal(t, []string{"same"}, report.Unchanged)
			for _, name := range []string{"moved", "another user"} {
				assert.Contains(t, item(name, report.Warnings), "stored credentials are deleted", name)
			}
			closed := []string{saved["fewer servers"].Id, saved["moved"].Id, saved["another user"].Id}
			if strategy == replace {
				assert.Equal(t, []string{"missing"}, report.Deleted)
				assert.Contains(t, item("", report.Warnings), "stored credentials")
				closed = append(closed, saved["missing"].Id)
			} else {
				assert.Empty(t, report.Deleted)
			}
			assert.ElementsMatch(t, closed, w.pool.closed, "a new description leaves the connection open")

			all, err := w.connections.ListAll(t.Context())
			require.NoError(t, err)
			for _, c := range all {
				if was, ok := saved[c.Name]; ok {
					assert.Equal(t, was.Id, c.Id)
				}
				switch c.Name {
				case "moved", "another user":
					assert.Nil(t, c.Auth.Password, c.Name)
				case "new":
					assert.Nil(t, c.Auth)
				default:
					assert.Equal(t, new("pw ann"), c.Auth.Password, c.Name)
				}
			}
		})
	}
}

func TestSources_AreMatchedByName(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	repository := "https://example.com/shop.git"
	saved := map[string]*entities.ProtoSource{}
	for _, name := range []string{"same server", "another server", "another type", "missing"} {
		source := w.source(&entities.ProtoSourceCreate{Name: name, SourceType: entities.SourceTypeGit, Repository: repository, Token: new("tok")})
		updated, _, err := w.sources.SelectRef(t.Context(), source.Id, "refs/heads/main")
		require.NoError(t, err)
		saved[name] = updated
	}
	// An upload whose files were lost on the way, as a full disk leaves it.
	w.uploadSource("unfinished")

	report := w.load(file(t, map[string]any{"proto_sources": []protoSourceItem{
		{Name: "same server", SourceType: "git", Repository: "https://example.com/new.git"},
		{Name: "another server", SourceType: "git", Repository: "https://evil.example.com/shop.git", Ref: "refs/tags/gone"},
		{Name: "another type", SourceType: "upload"},
		{Name: "unfinished", SourceType: "upload", Upload: &uploadItem{Files: []uploadFileItem{{Path: "shop.proto", Content: orderV1}}}},
	}}), replace)["proto_sources"]

	assert.Equal(t, []string{"same server", "another server", "another type", "unfinished"}, report.Changed)
	assert.Equal(t, []string{"missing"}, report.Deleted)
	assert.Contains(t, item("another server", report.Warnings), "token is deleted")
	assert.Contains(t, item("", report.Warnings), "tokens and schemas")
	require.Len(t, report.Unfinished, 1)
	assert.Contains(t, item("another server", report.Unfinished), "the version refs/tags/gone was not fetched")

	all, err := w.sources.ListAllSources(t.Context())
	require.NoError(t, err)
	got := map[string]*entities.ProtoSource{}
	for _, source := range all {
		got[source.Name] = source
	}
	assert.Equal(t, new("tok"), got["same server"].Token)
	assert.Equal(t, saved["same server"].ActiveSchema.Fingerprint, got["same server"].ActiveSchema.Fingerprint, "the schema stays")
	assert.Nil(t, got["another server"].Token)
	assert.Equal(t, saved["another type"].Id, got["another type"].Id)
	assert.Nil(t, got["another type"].ActiveSchema)
	assert.NotNil(t, got["unfinished"].ActiveSchema, "a repeated import finishes the job")
}

func TestSources_AnEmptyPathIsNoChange(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	repository := "https://example.com/shop.git"
	w.source(&entities.ProtoSourceCreate{Name: "shop", SourceType: entities.SourceTypeGit, Repository: repository})

	report := w.load(file(t, map[string]any{"proto_sources": []protoSourceItem{
		{Name: "shop", SourceType: "git", Repository: repository, ImportRoots: []string{""}, ExcludePrefixes: []string{""}},
	}}), replace)["proto_sources"]

	assert.Equal(t, []string{"shop"}, report.Unchanged)
	assert.Empty(t, report.Changed)
}

func TestSources_WarnOfADirectoryThatIsNotHere(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "shop.proto"), []byte(orderV1), 0o600))

	report := w.load(file(t, map[string]any{"proto_sources": []protoSourceItem{
		{Name: "here", SourceType: "local", LocalPath: &dir},
		{Name: "off", SourceType: "local", LocalPath: &dir, Disabled: true},
		{Name: "gone", SourceType: "local", LocalPath: new("/no/such/dir"), WatcherEnabled: true},
	}}), merge)["proto_sources"]

	require.Len(t, report.Warnings, 1)
	assert.Contains(t, item("gone", report.Warnings), "/no/such/dir")
	all, err := w.sources.ListAllSources(t.Context())
	require.NoError(t, err)
	assert.NotNil(t, all[0].ActiveSchema, "the directory is compiled")
	assert.False(t, all[1].Enabled)
	assert.Nil(t, all[1].ActiveSchema)
}

func TestMappings_NeedTheirSource(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	here := w.uploadSource("here")
	w.mapTo("orphan", "T", "deleted", nil)
	mappings := []mappingItem{
		{Pattern: "by.name", MessageType: "T", SourceName: "here", SourceID: "id elsewhere"},
		{Pattern: "by.id", MessageType: "T", SourceID: here.Id},
		{Pattern: "orphan", MessageType: "T2", SourceID: "deleted"},
		{Pattern: "lost.name", MessageType: "T", SourceName: "nowhere", SourceID: "id elsewhere"},
		{Pattern: "lost.id", MessageType: "T", SourceID: "id elsewhere"},
		{Pattern: "along", MessageType: "T", SourceName: "along"},
	}

	report := w.load(file(t, map[string]any{"mappings": mappings}), merge)["mappings"]
	assert.Equal(t, []string{"by.name", "by.id"}, report.Added)
	assert.Equal(t, []string{"orphan"}, report.Changed, "what is stored already goes on")
	require.Len(t, report.Skipped, 3)
	assert.Contains(t, item("lost.name", report.Skipped), `"nowhere"`)
	assert.Contains(t, item("lost.id", report.Skipped), "neither here nor in the file")

	report = w.load(file(t, map[string]any{
		"mappings": mappings, "proto_sources": []protoSourceItem{{Name: "along", SourceType: "upload"}},
	}), merge)["mappings"]
	assert.Equal(t, []string{"along"}, report.Added, "the file brings its source")
	require.Len(t, report.Skipped, 2)
}

func TestMappings_Pins(t *testing.T) {
	t.Parallel()
	for _, strategy := range strategies {
		w := newWorkspace(t)
		source := w.upload(w.uploadSource("shop"), orderV1)
		w.mapTo("pinned", "shop.Order", source.Id, &source.ActiveSchema.Fingerprint)

		report := w.load(file(t, map[string]any{"mappings": []mappingItem{
			{Pattern: "pinned", MessageType: "shop.Order", SourceName: "shop"},
			{Pattern: "lost", MessageType: "shop.Order", SourceName: "shop", PinnedFingerprint: new("0123456789abcdef")},
		}}), strategy)["mappings"]
		require.Len(t, report.Warnings, 1)
		assert.Contains(t, item("lost", report.Warnings), "0123456789ab")

		want := &source.ActiveSchema.Fingerprint
		if strategy == replace {
			want = nil
		}
		assert.Equal(t, want, w.mappings.Resolver(t.Context()).Resolve("pinned").PinnedFingerprint, strategy)
	}
}

// TestMappings_ReplaceTakesOverWhichOneWins swaps two mappings of one pattern, of which the first one decodes.
func TestMappings_ReplaceTakesOverWhichOneWins(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	a, b := w.uploadSource("a"), w.uploadSource("b")
	w.mapTo("x", "A", a.Id, nil)
	w.mapTo("x", "B", b.Id, nil)
	require.Equal(t, "A", w.mappings.Resolver(t.Context()).Resolve("x").MessageType)

	w.load(file(t, map[string]any{"mappings": []mappingItem{
		{Pattern: "x", MessageType: "B", SourceName: "b"}, {Pattern: "x", MessageType: "A", SourceName: "a"},
	}}), replace)
	assert.Equal(t, "B", w.mappings.Resolver(t.Context()).Resolve("x").MessageType)
	all, err := w.mappings.ListAll(t.Context())
	require.NoError(t, err)
	assert.Len(t, all, 2)
}

// TestTemplates_PairRepeatedNames imports one name three times into a workspace that has it twice.
func TestTemplates_PairRepeatedNames(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	for _, name := range []string{"same", "same", "other"} {
		_, err := w.templates.Create(t.Context(), &entities.MessageTemplateCreate{Name: name, Subject: "s", Data: "old"})
		require.NoError(t, err)
	}
	payload := file(t, map[string]any{"templates": []templateItem{
		{Name: "same", Subject: "s", Data: "1"}, {Name: "same ", Subject: "s", Data: "2"}, {Name: "same", Subject: "s", Data: "3"},
	}})

	report := w.load(payload, merge)["templates"]
	assert.Equal(t, []string{"same", "same"}, report.Changed)
	assert.Equal(t, []string{"same"}, report.Added)
	report = w.load(payload, replace)["templates"]
	assert.Equal(t, []string{"other"}, report.Deleted)
	all, err := w.templates.ListAll(t.Context())
	require.NoError(t, err)
	var data []string
	for _, template := range all {
		data = append(data, template.Data)
	}
	assert.ElementsMatch(t, []string{"1", "2", "3"}, data)
}

func TestSettings_NameWhatChanges(t *testing.T) {
	t.Parallel()
	payload := []byte(`{"version":1,"sections":{"settings":{"version":1,"settings":{"Display":{"Density":"comfortable","JsonIndentSize":4}}}}}`)
	for _, strategy := range strategies {
		w := newWorkspace(t)
		_, err := w.settings.Update(t.Context(), &entities.UserSettingsUpdate{
			Display:  &entities.DisplaySettings{Density: new("compact")},
			Behavior: &entities.BehaviorSettings{ConfirmDeleteObject: new(false)},
		})
		require.NoError(t, err)

		report := w.load(payload, strategy)["settings"]
		assert.Equal(t, []string{"Display.JsonIndentSize"}, report.Added)
		assert.Equal(t, []string{"Display.Density"}, report.Changed)
		got, err := w.settings.Get(t.Context())
		require.NoError(t, err)
		assert.Equal(t, new("comfortable"), got.Display.Density)
		if strategy == replace {
			assert.Equal(t, []string{"Behavior.ConfirmDeleteObject"}, report.Deleted)
			assert.Nil(t, got.Behavior)
		} else {
			assert.Equal(t, []string{"Behavior.ConfirmDeleteObject"}, report.Unchanged)
			assert.NotNil(t, got.Behavior)
		}
	}
}

// TestSettings_EveryValueOutOfRangeIsNamed imports settings that several rules refuse, next to one that is fine.
func TestSettings_EveryValueOutOfRangeIsNamed(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	payload := []byte(`{"version":1,"sections":{"settings":{"version":1,"settings":{"Messages":{"DefaultPageSize":10000,"DefaultDirection":"forward",` +
		`"ExportRangeLimit":0},"Display":{"JsonIndentSize":8}}}}}`)

	preview, err := w.Validate(t.Context(), entities.WorkspaceImport{Payload: payload, Strategy: merge})

	require.NoError(t, err)
	var texts []string
	for _, problem := range preview.Reports[0].Problems {
		texts = append(texts, problem.Text)
	}
	assert.Equal(t, []string{
		"messages default page size: must be greater than or equal to 1 and less than or equal to 500",
		"messages export range limit: must be greater than or equal to 1 and less than or equal to 10000000",
		"display json indent size: must be in list [2, 4]",
	}, texts)
}

// TestBadEntries_AreNamedAndNothingIsSaved puts one bad entry next to a good one, in a file with another good section.
func TestBadEntries_AreNamedAndNothingIsSaved(t *testing.T) {
	t.Parallel()
	servers := []string{"nats://h:4222"}
	tests := map[string]struct {
		section, name string
		items         any
	}{
		"mixed credentials":     {"connections", "bad", []connectionItem{{Name: "ok", URLs: servers}, {Name: "bad", URLs: []string{"nats://a@h:4222", "nats://b@h:4222"}}}},
		"a connection twice":    {"connections", "dup", []connectionItem{{Name: "dup", URLs: servers}, {Name: "dup ", URLs: servers}}},
		"a long name":           {"connections", strings.Repeat("x", 9999), []connectionItem{{Name: strings.Repeat("x", 9999), URLs: servers}}},
		"no name":               {"templates", "(no name)", []templateItem{{Subject: "a"}}},
		"a template to nowhere": {"templates", "bad", []templateItem{{Name: "bad", Subject: "a..b"}}},
		"a header in lines":     {"templates", "bad", []templateItem{{Name: "bad", Headers: headerValues{"H": {"ok", "a\nb"}}}}},
		"no source type":        {"proto_sources", "bad", []protoSourceItem{{Name: "bad"}}},
		"a source twice":        {"proto_sources", "dup", []protoSourceItem{{Name: "dup", SourceType: "upload"}, {Name: "dup", SourceType: "upload"}}},
		"a broken upload":       {"proto_sources", "bad", []protoSourceItem{{Name: "bad", SourceType: "upload", Upload: &uploadItem{DescriptorSet: []byte("no")}}}},
		"a broken version": {"proto_sources", "bad", []protoSourceItem{
			{Name: "bad", SourceType: "upload", Versions: []versionItem{{Revision: "r", Fingerprint: "f", DescriptorSet: []byte("no")}}},
		}},
		"a malformed pattern": {"mappings", "a..b", []mappingItem{{Pattern: "a..b", MessageType: "T", SourceName: "here"}}},
		"no message type":     {"mappings", "a.b", []mappingItem{{Pattern: "a.b", SourceName: "here"}}},
		"a mapping twice": {"mappings", "a.b", []mappingItem{
			{Pattern: "a.b", MessageType: "T", SourceName: "here"}, {Pattern: " a.b ", MessageType: "T", SourceName: "here"},
		}},
	}
	for name, tt := range tests {
		for _, strategy := range strategies {
			t.Run(name+" "+string(strategy), func(t *testing.T) {
				t.Parallel()
				w := newWorkspace(t)
				w.uploadSource("here")
				before := w.snapshot()
				sections := map[string]any{"templates": []templateItem{{Name: "good", Subject: "a"}}}
				sections[tt.section] = tt.items
				in := entities.WorkspaceImport{Payload: file(t, sections), Strategy: strategy}

				preview, err := w.Validate(t.Context(), in)
				require.NoError(t, err)
				var problems []entities.WorkspaceNote
				for _, report := range preview.Reports {
					problems = append(problems, report.Problems...)
				}
				require.Len(t, problems, 1)
				assert.Equal(t, tt.name, problems[0].Item)
				assert.NotEmpty(t, problems[0].Text)

				_, err = w.Import(t.Context(), in)
				refused, ok := errors.AsType[*errs.WorkspaceProblemsError](err)
				require.True(t, ok, "%v", err)
				assert.Len(t, refused.Problems, 1)
				assert.Equal(t, before, w.snapshot())
			})
		}
	}
}

// TestDamagedSections_AreRefused checks that a section without content does not read as an empty one, which would delete
// everything on replace.
func TestDamagedSections_AreRefused(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	for _, key := range []string{"connections", "proto_sources", "mappings", "templates", "settings"} {
		for raw, want := range map[string]string{
			`null`: sectionDamaged, `{}`: sectionDamaged, `[]`: sectionDamaged, `{"items":[]}`: sectionDamaged, `{"version":1}`: sectionDamaged,
			`{"version":1,"items":{}}`: sectionDamaged, `{"version":0}`: sectionDamaged, `{"version":2,"items":[]}`: sectionNewer,
		} {
			if key == "settings" && strings.HasPrefix(raw, `{"version":1`) {
				continue // settings are one object, and a file may leave it out
			}
			preview, err := w.Validate(t.Context(), entities.WorkspaceImport{
				Payload: []byte(`{"version":1,"sections":{"` + key + `":` + raw + `}}`), Strategy: replace,
			})
			require.NoError(t, err)
			require.Len(t, preview.Reports, 1)
			assert.Equal(t, key, preview.Reports[0].Key)
			assert.Equal(t, []entities.WorkspaceNote{{Text: want}}, preview.Reports[0].Problems, "%s %s", key, raw)
		}
	}
}

// TestNullLists_ReadAsEmpty reads the files of natscope 0.12, which writes "items": null for a section without entries.
func TestNullLists_ReadAsEmpty(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	reports := w.load(file(t, map[string]any{"connections": nil, "proto_sources": nil, "mappings": nil, "templates": nil}), merge)
	for key, report := range reports {
		assert.Equal(t, entities.WorkspaceSectionReport{Key: key}, report)
	}
}

// failing is a section that cannot save.
type failing struct{ workspacesvc.Section }

func (failing) Key() string { return "zzz" }

func (failing) Plan(context.Context, workspacesvc.SectionImport) (workspacesvc.Plan, error) {
	return workspacesvc.Plan{Apply: func(context.Context) (workspacesvc.Finish, error) { return nil, errDiskFull }}, nil
}

var errDiskFull = errors.New("database or disk is full")

// TestImport_SavesAllOrNothing breaks off a replace after most sections have saved theirs.
func TestImport_SavesAllOrNothing(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t, failing{})
	fill(w)
	before, stored := w.snapshot(), w.vault.Sets()
	payload := file(t, map[string]any{
		"connections":   []connectionItem{{Name: "password", URLs: []string{"nats://elsewhere:4222"}}},
		"proto_sources": []protoSourceItem{}, "templates": []templateItem{}, "mappings": []mappingItem{}, "zzz": nil,
	})

	_, err := w.Import(t.Context(), entities.WorkspaceImport{Payload: payload, Strategy: replace})
	require.ErrorIs(t, err, errDiskFull)
	assert.Equal(t, before, w.snapshot())
	assert.ElementsMatch(t, stored, w.vault.Sets())
	assert.Empty(t, w.pool.closed)
	assert.NotNil(t, w.mappings.Resolver(t.Context()).Resolve("orders.a"))
}

// TestImport_RefusesAnotherPlanThanThePreview deletes nothing the user has not seen in the preview.
func TestImport_RefusesAnotherPlanThanThePreview(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	in := entities.WorkspaceImport{Payload: file(t, map[string]any{"connections": []connectionItem{}}), Strategy: replace}
	preview, err := w.Validate(t.Context(), in)
	require.NoError(t, err)
	w.connect(&entities.SavedConnectionCreate{Name: "added meanwhile", URLs: []string{"nats://h:4222"}})

	in.PlanID = preview.PlanID
	_, err = w.Import(t.Context(), in)
	require.ErrorIs(t, err, errs.ErrWorkspacePlanChanged)
	all, err := w.connections.ListAll(t.Context())
	require.NoError(t, err)
	assert.Len(t, all, 1)
}

// TestImport_RefusesAnotherVersionThanThePreview covers the edits the names in the preview do not show.
func TestImport_RefusesAnotherVersionThanThePreview(t *testing.T) {
	t.Parallel()
	for name, strategy := range map[string]entities.WorkspaceStrategy{"an entry to change": merge, "an entry to delete": replace} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			w := newWorkspace(t)
			stored := w.connect(&entities.SavedConnectionCreate{Name: "prod", URLs: []string{"nats://h:4222"}})
			items := []connectionItem{}
			if strategy == merge {
				items = append(items, connectionItem{Name: "prod", URLs: []string{"nats://h:4222"}, Description: new("of the file")})
			}
			in := entities.WorkspaceImport{Payload: file(t, map[string]any{"connections": items}), Strategy: strategy}
			preview, err := w.Validate(t.Context(), in)
			require.NoError(t, err)

			_, err = w.connections.Update(t.Context(), &entities.SavedConnectionUpdate{Id: stored.Id, Description: new("of a colleague")})
			require.NoError(t, err)
			in.PlanID = preview.PlanID
			_, err = w.Import(t.Context(), in)
			require.ErrorIs(t, err, errs.ErrWorkspacePlanChanged)
			all, err := w.connections.ListAll(t.Context())
			require.NoError(t, err)
			require.Len(t, all, 1)
			assert.Equal(t, "of a colleague", *all[0].Description)

			preview, err = w.Validate(t.Context(), in)
			require.NoError(t, err)
			in.PlanID = preview.PlanID
			_, err = w.Import(t.Context(), in)
			require.NoError(t, err, "the next preview shows the edit, and the user may agree to lose it")
		})
	}
}

func TestExport_ListsMoreThanOnePage(t *testing.T) {
	t.Parallel()
	w := newWorkspace(t)
	const count = entities.MaxListLimit + 1
	templates := make([]*entities.MessageTemplateCreate, count)
	for i := range templates {
		templates[i] = &entities.MessageTemplateCreate{Name: "t", Subject: "s"}
	}
	_, err := w.templates.BulkCreate(t.Context(), templates)
	require.NoError(t, err)

	var exported entities.WorkspaceFile
	require.NoError(t, json.Unmarshal(w.export(), &exported))
	assert.Len(t, slices.Collect(maps.Keys(exported.Sections)), 5)
	items, problem := decodeItems[templateItem](exported.Sections["templates"])
	assert.Empty(t, problem)
	assert.Len(t, items, int(count))
}

// TestTemplateHeaders_ReadAsTheyAreWritten keeps a header with one value a plain text in the file.
func TestTemplateHeaders_ReadAsTheyAreWritten(t *testing.T) {
	t.Parallel()
	text := `{"Many":["a","b"],"One":"x"}`
	var headers headerValues
	require.NoError(t, json.Unmarshal([]byte(text), &headers))
	assert.Equal(t, headerValues{"Many": {"a", "b"}, "One": {"x"}}, headers)
	written, err := json.Marshal(headers)
	require.NoError(t, err)
	assert.JSONEq(t, text, string(written))

	for _, value := range []string{"1", "null", "[1]", `["a",null]`, `{"a":"b"}`} {
		_, problem := decodeItems[templateItem](json.RawMessage(`{"version":1,"items":[{"name":"ok"},{"name":"order","headers":{"X-N":` + value + `}}]}`))
		assert.Equal(t, `order: the value of the header "X-N" is neither a text nor a list of texts`, problem, value)
	}
}
