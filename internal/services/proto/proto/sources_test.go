// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/secrets"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"

	fwsvc "github.com/dmit-4884/natscope/internal/services/filewatcher"
	gitfetchersvc "github.com/dmit-4884/natscope/internal/services/gitfetcher"
	conflictssqlite "github.com/dmit-4884/natscope/internal/storages/proto/conflicts/sqlite"
	descriptorssqlite "github.com/dmit-4884/natscope/internal/storages/proto/descriptors/sqlite"
	filesetssqlite "github.com/dmit-4884/natscope/internal/storages/proto/filesets/sqlite"
	sourcessqlite "github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite"
)

const (
	orderV1 = `syntax = "proto3";
package shop;
message Order { string id = 1; }
`
	orderV2 = `syntax = "proto3";
package shop;
message Order { string id = 1; int64 total = 2; }
message Refund { string order_id = 1; }
`
	brokenProto = `syntax = "proto3";
package shop;
message Order { strin id = 1; }
`
)

type fakeGit struct {
	mu      sync.Mutex
	refs    []entities.ProtoRef
	trees   map[string]string
	fetches int
	// validated are the URLs that were probed, with their credentials.
	validated []string
}

func newFakeGit() *fakeGit {
	return &fakeGit{trees: map[string]string{}}
}

func (g *fakeGit) commit(revision, content string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.trees[revision] = content
}

func (g *fakeGit) point(name string, kind entities.RefKind, revision string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for i := range g.refs {
		if g.refs[i].Name == name && g.refs[i].Kind == kind {
			g.refs[i].Revision = revision
			return
		}
	}
	g.refs = append(g.refs, entities.ProtoRef{Name: name, Kind: kind, Revision: revision})
}

func (g *fakeGit) fetchCount() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.fetches
}

func (g *fakeGit) ListRefs(context.Context, string) ([]entities.ProtoRef, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return append([]entities.ProtoRef(nil), g.refs...), nil
}

func (g *fakeGit) ResolveRef(_ context.Context, _ string, ref string) (entities.ProtoRef, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, r := range g.refs {
		full := map[entities.RefKind]string{entities.RefKindTag: "refs/tags/", entities.RefKindBranch: "refs/heads/"}[r.Kind] + r.Name
		if ref == r.Name || ref == full {
			return r, nil
		}
	}
	if _, ok := g.trees[ref]; ok {
		return entities.ProtoRef{Name: ref, Kind: entities.RefKindCommit, Revision: ref}, nil
	}
	return entities.ProtoRef{}, fmt.Errorf("%w: %q", errs.ErrProtoRefNotFound, ref)
}

func (g *fakeGit) Fetch(_ context.Context, _ string, ref entities.ProtoRef) (*gitfetchersvc.FetchResult, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.fetches++
	content, ok := g.trees[ref.Revision]
	if !ok {
		return nil, fmt.Errorf("%w: %q", errs.ErrProtoRefNotFound, ref.Name)
	}
	return &gitfetchersvc.FetchResult{
		Revision: ref.Revision,
		Files:    []entities.ProtoFileEntry{{Path: "shop.proto", Content: content}},
	}, nil
}

func (g *fakeGit) ValidateRepository(_ context.Context, repositoryURL string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.validated = append(g.validated, repositoryURL)
	return nil
}

type fakeWatcher struct {
	mu      sync.Mutex
	watched map[string]string
	// err is what Watch and Err report.
	err error
}

func (w *fakeWatcher) Watch(sourceID, dirPath string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.watched == nil {
		w.watched = map[string]string{}
	}
	w.watched[sourceID] = dirPath
	return w.err
}

func (w *fakeWatcher) Unwatch(sourceID string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(w.watched, sourceID)
}

func (w *fakeWatcher) isWatching(sourceID string) bool {
	return w.path(sourceID) != ""
}

func (w *fakeWatcher) path(sourceID string) string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.watched[sourceID]
}

func (w *fakeWatcher) Err(string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.err
}

func (w *fakeWatcher) SetCallback(fwsvc.ChangeCallback) {}
func (w *fakeWatcher) Start() error                     { return nil }
func (w *fakeWatcher) Stop()                            {}

type testEnv struct {
	svc         *Service
	git         *fakeGit
	bsr         *fakeBSR
	watcher     *fakeWatcher
	descriptors *descriptorssqlite.Storage
	fileSets    *filesetssqlite.Storage
	sources     *sourcessqlite.Storage
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	return newTestEnvWithVault(t, secrets.NewMemory())
}

func newTestEnvWithVault(t *testing.T, vault secrets.Vault) *testEnv {
	t.Helper()
	db := storagetest.Open(t)
	env := &testEnv{
		git:         newFakeGit(),
		bsr:         newFakeBSR(),
		watcher:     &fakeWatcher{},
		descriptors: descriptorssqlite.New(db),
		fileSets:    filesetssqlite.New(db),
		sources:     sourcessqlite.New(db, vault),
	}
	env.svc = New(env.sources, env.fileSets, env.descriptors, conflictssqlite.New(db), env.git, env.bsr, nil, env.watcher)
	return env
}

func newBareService() *Service {
	return New(nil, nil, nil, nil, nil, nil, nil, nil)
}

func (e *testEnv) createGit(t *testing.T) *entities.ProtoSource {
	t.Helper()
	src, err := e.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "git-" + t.Name(), SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git",
	})
	require.NoError(t, err)
	return src
}

func (e *testEnv) createLocal(t *testing.T, files map[string]string) (*entities.ProtoSource, string) {
	t.Helper()
	dir := t.TempDir()
	writeTree(t, dir, files)
	src, err := e.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "local-" + t.Name(), SourceType: entities.SourceTypeLocal, LocalPath: &dir,
	})
	require.NoError(t, err)
	return src, dir
}

// backdateSchema sets the compile time of a local source's schema to the epoch, which the next compile overwrites.
func (e *testEnv) backdateSchema(t *testing.T, sourceID string) {
	t.Helper()
	schema, err := e.descriptors.Get(t.Context(), sourceID, LocalRevision)
	require.NoError(t, err)
	schema.CompiledAt = 0
	require.NoError(t, e.descriptors.Save(t.Context(), schema))
}

func (e *testEnv) compiledSinceBackdate(t *testing.T, sourceID string) bool {
	t.Helper()
	schema, err := e.descriptors.Get(t.Context(), sourceID, LocalRevision)
	require.NoError(t, err)
	return schema.CompiledAt != 0
}

func writeTree(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for p, content := range files {
		full := filepath.Join(dir, filepath.FromSlash(p))
		require.NoError(t, os.MkdirAll(filepath.Dir(full), 0o755))
		require.NoError(t, os.WriteFile(full, []byte(content), 0o644))
	}
}

func messageNames(svc *Service, t *testing.T, sourceID string) []string {
	t.Helper()
	types, err := svc.ListTypes(t.Context(), "")
	require.NoError(t, err)
	var out []string
	for _, m := range types {
		if m.SourceID == sourceID && m.Kind == entities.SchemaTypeMessage {
			out = append(out, m.FullName)
		}
	}
	return out
}

func TestSelectRef_CompilesAndActivates(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.point("v1.0.0", entities.RefKindTag, "aaa")
	src := env.createGit(t)

	got, outcome, err := env.svc.SelectRef(t.Context(), src.Id, "v1.0.0")
	require.NoError(t, err)
	require.True(t, outcome.Valid, "diagnostics: %v", outcome.Diagnostics)
	assert.Equal(t, 1, outcome.MessageTypes)
	assert.Equal(t, &entities.ProtoRef{Name: "v1.0.0", Kind: entities.RefKindTag, Revision: "aaa"}, got.SelectedRef)
	require.NotNil(t, got.ActiveSchema)
	assert.Equal(t, "aaa", got.ActiveSchema.Revision)
	assert.NotEmpty(t, got.ActiveSchema.Fingerprint)
	assert.True(t, got.LastCompile.Ok)
	assert.Equal(t, []string{"shop.Order"}, messageNames(env.svc, t, src.Id))

	stored, err := env.sources.Get(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Equal(t, got.SelectedRef, stored.SelectedRef, "selected ref is persisted")
	assert.Equal(t, got.ActiveSchema, stored.ActiveSchema, "active schema is persisted")
}

func TestSelectRef_ReusesCompiledRevision(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.point("v1.0.0", entities.RefKindTag, "aaa")
	env.git.point("main", entities.RefKindBranch, "aaa")
	src := env.createGit(t)

	_, _, err := env.svc.SelectRef(t.Context(), src.Id, "v1.0.0")
	require.NoError(t, err)
	got, outcome, err := env.svc.SelectRef(t.Context(), src.Id, "main")
	require.NoError(t, err)
	assert.True(t, outcome.Valid)
	assert.Equal(t, "main", got.SelectedRef.Name)
	assert.Equal(t, 1, env.git.fetchCount(), "a revision compiled once is not fetched again")
}

func TestRefreshSource_FollowsMovedBranch(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.commit("bbb", orderV2)
	env.git.point("main", entities.RefKindBranch, "aaa")
	src := env.createGit(t)

	first, _, err := env.svc.SelectRef(t.Context(), src.Id, "main")
	require.NoError(t, err)
	oldFingerprint := first.ActiveSchema.Fingerprint

	env.git.point("main", entities.RefKindBranch, "bbb")
	got, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	require.True(t, outcome.Valid)
	assert.Equal(t, "bbb", got.SelectedRef.Revision)
	assert.Equal(t, "bbb", got.ActiveSchema.Revision)
	assert.NotEqual(t, oldFingerprint, got.ActiveSchema.Fingerprint)
	assert.ElementsMatch(t, []string{"shop.Order", "shop.Refund"}, messageNames(env.svc, t, src.Id))

	revisions, err := env.svc.ListRevisions(t.Context(), src.Id)
	require.NoError(t, err)
	require.Len(t, revisions, 2)
	assert.Equal(t, "bbb", revisions[0].Revision, "newest first")
	assert.True(t, revisions[0].Active)
	assert.False(t, revisions[1].Active)
	assert.Equal(t, oldFingerprint, revisions[1].Fingerprint)

	pinned, err := env.svc.Decode(t.Context(), entities.CodecRequest{
		SourceID: src.Id, Fingerprint: oldFingerprint, MessageType: "shop.Refund", Data: []byte{0x0a, 0x01, 'x'},
	})
	require.NoError(t, err)
	assert.Equal(t, entities.DecodeFailed, pinned.Status, "the pinned old schema has no Refund")
	assert.Contains(t, pinned.Error, "has no message type shop.Refund")

	_, err = env.svc.DescribeType(t.Context(), src.Id, oldFingerprint, "shop.Refund", false)
	require.ErrorIs(t, err, errs.ErrProtoTypeNotFound, "describing follows the pin too")
	_, err = env.svc.DescribeType(t.Context(), src.Id, "", "shop.Refund", false)
	require.NoError(t, err)
	_, err = env.svc.GenerateExample(t.Context(), src.Id, oldFingerprint, "shop.Refund")
	require.ErrorIs(t, err, errs.ErrProtoMessageNotFound)
}

func TestRefreshSource_StaysOnABranchThatSharesItsNameWithATag(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src := env.createGit(t)
	for _, revision := range []string{"r1", "r2", "r3"} {
		env.git.commit(revision, orderV1)
	}
	env.git.point("release", entities.RefKindTag, "r1")
	env.git.point("release", entities.RefKindBranch, "r2")

	got, _, err := env.svc.SelectRef(t.Context(), src.Id, "refs/heads/release")
	require.NoError(t, err)
	require.Equal(t, entities.ProtoRef{Name: "release", Kind: entities.RefKindBranch, Revision: "r2"}, *got.SelectedRef)

	env.git.point("release", entities.RefKindBranch, "r3")
	got, _, err = env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Equal(t, entities.ProtoRef{Name: "release", Kind: entities.RefKindBranch, Revision: "r3"}, *got.SelectedRef)

	_, _, err = env.svc.SelectRef(t.Context(), src.Id, "release")
	require.NoError(t, err)
	got, _, err = env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Equal(t, entities.ProtoRef{Name: "release", Kind: entities.RefKindTag, Revision: "r1"}, *got.SelectedRef)
}

func TestRefreshSource_RecompilesGitAfterSettingsChange(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.point("main", entities.RefKindBranch, "aaa")
	src := env.createGit(t)
	_, _, err := env.svc.SelectRef(t.Context(), src.Id, "main")
	require.NoError(t, err)

	_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, ExcludePrefixes: []string{"shop.proto"}})
	require.NoError(t, err)
	_, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.False(t, outcome.Valid, "the excluded file leaves nothing to compile")
	assert.Equal(t, 1, env.git.fetchCount(), "the stored files are recompiled, not fetched again")
}

func TestRefreshSource_SkipsWhenTheRefChanged(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.commit("bbb", orderV2)
	env.git.point("main", entities.RefKindBranch, "aaa")
	env.git.point("v2", entities.RefKindTag, "bbb")
	src := env.createGit(t)
	_, _, err := env.svc.SelectRef(t.Context(), src.Id, "main")
	require.NoError(t, err)
	stale, err := env.sources.Get(t.Context(), src.Id)
	require.NoError(t, err)
	_, _, err = env.svc.SelectRef(t.Context(), src.Id, "v2")
	require.NoError(t, err)

	got, _, err := env.svc.switchRef(t.Context(), src.Id, *stale.SelectedRef, stale)
	require.NoError(t, err)
	assert.Equal(t, "v2", got.SelectedRef.Name, "a refresh that started before the switch does not undo it")
}

func TestSelectRef_CompileErrorKeepsPreviousSchema(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.commit("bad", brokenProto)
	env.git.point("v1", entities.RefKindTag, "aaa")
	env.git.point("v2", entities.RefKindTag, "bad")
	src := env.createGit(t)

	_, _, err := env.svc.SelectRef(t.Context(), src.Id, "v1")
	require.NoError(t, err)

	got, outcome, err := env.svc.SelectRef(t.Context(), src.Id, "v2")
	require.NoError(t, err, "compile errors come back in the outcome")
	assert.False(t, outcome.Valid)
	require.NotEmpty(t, outcome.Diagnostics)
	assert.Equal(t, "v1", got.SelectedRef.Name)
	assert.Equal(t, "aaa", got.ActiveSchema.Revision)
	assert.False(t, got.LastCompile.Ok)

	_, err = env.fileSets.Get(t.Context(), src.Id, "bad")
	assert.ErrorIs(t, err, errs.ErrProtoFileSetNotFound, "files of a broken revision are not kept")
}

func TestSelectRef_Errors(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	gitSrc := env.createGit(t)
	localSrc, _ := env.createLocal(t, map[string]string{"a.proto": orderV1})

	_, _, err := env.svc.SelectRef(t.Context(), gitSrc.Id, "nope")
	require.ErrorIs(t, err, errs.ErrProtoRefNotFound)

	_, _, err = env.svc.SelectRef(t.Context(), localSrc.Id, "main")
	require.ErrorIs(t, err, errs.ErrInvalidRequest)

	_, err = env.svc.ListRefs(t.Context(), localSrc.Id)
	require.ErrorIs(t, err, errs.ErrInvalidRequest)

	_, _, err = env.svc.RefreshSource(t.Context(), gitSrc.Id)
	require.ErrorIs(t, err, errs.ErrInvalidRequest, "refresh needs a selected ref")

	_, _, err = env.svc.SelectRef(t.Context(), "missing", "main")
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
}

func TestRefreshSource_LocalRecompiles(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, dir := env.createLocal(t, map[string]string{"shop.proto": orderV1})

	first, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	require.True(t, outcome.Valid)
	assert.Equal(t, LocalRevision, first.ActiveSchema.Revision)

	writeTree(t, dir, map[string]string{"shop.proto": orderV2})
	second, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	require.True(t, outcome.Valid)
	assert.NotEqual(t, first.ActiveSchema.Fingerprint, second.ActiveSchema.Fingerprint)
	assert.ElementsMatch(t, []string{"shop.Order", "shop.Refund"}, messageNames(env.svc, t, src.Id))

	revisions, err := env.svc.ListRevisions(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Len(t, revisions, 1, "a local source keeps only its latest schema")
}

func TestRefreshSource_LocalDiagnostics(t *testing.T) {
	t.Parallel()

	t.Run("broken import returns diagnostics with a hint", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t)
		src, _ := env.createLocal(t, map[string]string{"a.proto": "syntax = \"proto3\";\nimport \"missing.proto\";\nmessage A {}\n"})

		got, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
		require.NoError(t, err)
		assert.False(t, outcome.Valid)
		var hint string
		for _, d := range outcome.Diagnostics {
			if d.MissingImport == "missing.proto" {
				hint = d.Hint
			}
		}
		assert.NotEmpty(t, hint)
		assert.Nil(t, got.ActiveSchema)
		assert.False(t, got.LastCompile.Ok)
	})

	t.Run("inferred roots are recorded", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t)
		src, _ := env.createLocal(t, map[string]string{
			"proto/common/t.proto": "syntax = \"proto3\";\npackage c;\nmessage T {}\n",
			"proto/api/s.proto":    "syntax = \"proto3\";\npackage a;\nimport \"common/t.proto\";\nmessage S { c.T t = 1; }\n",
		})

		got, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
		require.NoError(t, err)
		require.True(t, outcome.Valid, "diagnostics: %v", outcome.Diagnostics)
		assert.Equal(t, []string{"proto"}, got.LastCompile.Roots)
		assert.Equal(t, "inferred", got.LastCompile.RootsOrigin)
	})

	t.Run("missing local path", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t)
		src, _ := env.createLocal(t, nil)
		_, err := env.sources.Update(t.Context(), src.Id, func(src *entities.ProtoSource) { src.LocalPath = nil })
		require.NoError(t, err)
		_, _, err = env.svc.RefreshSource(t.Context(), src.Id)
		require.ErrorIs(t, err, errs.ErrInvalidRequest)
	})
}

func TestDeleteSource_PurgesSchemasAndFiles(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.point("v1", entities.RefKindTag, "aaa")
	src := env.createGit(t)
	_, _, err := env.svc.SelectRef(t.Context(), src.Id, "v1")
	require.NoError(t, err)

	require.NoError(t, env.svc.DeleteSource(t.Context(), src.Id))

	schemas, err := env.descriptors.ListRevisions(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Empty(t, schemas)
	_, err = env.fileSets.Get(t.Context(), src.Id, "aaa")
	require.ErrorIs(t, err, errs.ErrProtoFileSetNotFound)
	assert.Empty(t, messageNames(env.svc, t, src.Id))
}

func TestStart_BuildsMissingSchemasAndRefreshesBranches(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.commit("bbb", orderV2)
	env.git.point("v1", entities.RefKindTag, "aaa")
	env.git.point("main", entities.RefKindBranch, "aaa")

	tagSrc := env.createGit(t)
	_, err := env.sources.Update(t.Context(), tagSrc.Id, func(src *entities.ProtoSource) {
		src.SelectedRef = &entities.ProtoRef{Name: "v1", Kind: entities.RefKindTag, Revision: "aaa"}
	})
	require.NoError(t, err)

	branchSrc, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "branch", SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git",
	})
	require.NoError(t, err)
	_, _, err = env.svc.SelectRef(t.Context(), branchSrc.Id, "main")
	require.NoError(t, err)
	env.git.point("main", entities.RefKindBranch, "bbb")

	localSrc, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	_, err = env.svc.SetWatcher(t.Context(), localSrc.Id, true)
	require.NoError(t, err)
	env.watcher.Unwatch(localSrc.Id)

	env.svc.Start(t.Context())

	require.Eventually(t, func() bool {
		tagOK, _ := env.svc.hasSchema(t.Context(), tagSrc.Id, "aaa")
		localOK, _ := env.svc.hasSchema(t.Context(), localSrc.Id, LocalRevision)
		branch, err := env.sources.Get(t.Context(), branchSrc.Id)
		return tagOK && localOK && err == nil && branch.SelectedRef.Revision == "bbb"
	}, 10*time.Second, 20*time.Millisecond)
	assert.True(t, env.watcher.isWatching(localSrc.Id))
}

// TestStart_CatchesUpWithFilesEditedWhileStopped restarts the service over the storage of a watched local source.
func TestStart_CatchesUpWithFilesEditedWhileStopped(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, dir := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	_, err = env.sources.Update(t.Context(), src.Id, func(src *entities.ProtoSource) { src.WatcherEnabled = true })
	require.NoError(t, err)
	env.backdateSchema(t, src.Id)

	env.svc.catchUp(t.Context(), src.Id)
	assert.False(t, env.compiledSinceBackdate(t, src.Id), "unchanged files are not compiled again")

	writeTree(t, dir, map[string]string{"shop.proto": orderV2})
	restarted := New(env.sources, env.fileSets, env.descriptors, env.svc.conflictsStorage, env.git, env.bsr, nil, env.watcher)
	restarted.Start(t.Context())

	require.Eventually(t, func() bool { return len(messageNames(restarted, t, src.Id)) == 2 }, 10*time.Second, 10*time.Millisecond)
	assert.ElementsMatch(t, []string{"shop.Order", "shop.Refund"}, messageNames(restarted, t, src.Id))
}

func TestCatchUp_CompilesAgain(t *testing.T) {
	t.Parallel()

	tests := map[string]func(*entities.ProtoSource){
		"after the import roots changed":   func(src *entities.ProtoSource) { src.ImportRoots = []string{"."} },
		"when the last compile has failed": func(src *entities.ProtoSource) { src.LastCompile.Ok = false },
	}
	for name, change := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			env := newTestEnv(t)
			src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
			_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
			require.NoError(t, err)
			env.backdateSchema(t, src.Id)
			_, err = env.sources.Update(t.Context(), src.Id, change)
			require.NoError(t, err)

			env.svc.catchUp(t.Context(), src.Id)

			assert.True(t, env.compiledSinceBackdate(t, src.Id))
		})
	}
}

// slowVault answers reads as late as an OS keychain does.
type slowVault struct{ secrets.Vault }

func (v slowVault) Get(ctx context.Context, namespace, id string) (map[string]string, error) {
	time.Sleep(20 * time.Millisecond)
	return v.Vault.Get(ctx, namespace, id)
}

func TestConcurrentUpdatesOfASourceAllStay(t *testing.T) {
	t.Parallel()
	env := newTestEnvWithVault(t, slowVault{secrets.NewMemory()})
	src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{Name: "old", SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git", Token: new("secret")})
	require.NoError(t, err)

	var wg sync.WaitGroup
	wg.Go(func() {
		_, err := env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Name: new("new")})
		assert.NoError(t, err)
	})
	wg.Go(func() {
		_, err := env.svc.SetEnabled(t.Context(), src.Id, false)
		assert.NoError(t, err)
	})
	wg.Go(func() {
		env.svc.recordCompile(t.Context(), src.Id, &build{schema: &entities.ProtoDescriptor{MessageTypes: make([]string, 7)}})
	})
	wg.Wait()

	got, err := env.sources.Get(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Equal(t, "new", got.Name)
	assert.False(t, got.Enabled)
	require.NotNil(t, got.LastCompile)
	assert.Equal(t, int32(7), got.LastCompile.MessageCount)
	assert.Equal(t, "secret", *got.Token)
}

func TestCreateSource(t *testing.T) {
	t.Parallel()

	t.Run("git", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t)
		src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
			Name: "core-proto", SourceType: entities.SourceTypeGit,
			Repository: "https://gitlab.com/org/proto.git", Token: new("my-token"),
		})
		require.NoError(t, err)
		stored, err := env.sources.Get(t.Context(), src.Id)
		require.NoError(t, err)
		assert.Equal(t, "core-proto", stored.Name)
		assert.True(t, stored.Enabled)
		assert.Equal(t, "my-token", *stored.Token)
		assert.Nil(t, stored.SelectedRef)
	})

	t.Run("local starts the watcher only when asked", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t)
		dir := t.TempDir()
		watched, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
			Name: "watched", SourceType: entities.SourceTypeLocal, LocalPath: &dir, WatcherEnabled: new(true),
		})
		require.NoError(t, err)
		plain, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
			Name: "plain", SourceType: entities.SourceTypeLocal, LocalPath: &dir,
		})
		require.NoError(t, err)
		assert.True(t, env.watcher.isWatching(watched.Id))
		assert.False(t, env.watcher.isWatching(plain.Id))
	})

	t.Run("a watched local source builds its schema without a refresh", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t)
		dir := t.TempDir()
		writeTree(t, dir, map[string]string{"shop.proto": orderV1})

		src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
			Name: "watched", SourceType: entities.SourceTypeLocal, LocalPath: &dir, WatcherEnabled: new(true),
		})

		require.NoError(t, err)
		require.Eventually(t, func() bool {
			ok, _ := env.svc.hasSchema(t.Context(), src.Id, LocalRevision)
			return ok
		}, 10*time.Second, 20*time.Millisecond)
	})

	t.Run("duplicate name", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t)
		in := &entities.ProtoSourceCreate{Name: "dup", SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git"}
		_, err := env.svc.CreateSource(t.Context(), in)
		require.NoError(t, err)
		_, err = env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{Name: "dup", SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git"})
		require.ErrorIs(t, err, errs.ErrProtoSourceNameAlreadyInUse)
	})
}

func TestValidateCreateSource(t *testing.T) {
	t.Parallel()
	svc := newBareService()

	for _, in := range []entities.ProtoSourceCreate{
		{Name: "git", SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git"},
		{Name: "bsr", SourceType: " BSR ", Repository: "buf.build/acme/payments"},
	} {
		require.NoError(t, svc.ValidateCreateSource(&in), in.Name)
	}
	for name, in := range map[string]entities.ProtoSourceCreate{
		"a blank name":     {Name: "  ", SourceType: entities.SourceTypeGit},
		"no source type":   {Name: "x"},
		"no repository":    {Name: "x", SourceType: entities.SourceTypeGit, Repository: " "},
		"no directory":     {Name: "x", SourceType: entities.SourceTypeLocal, LocalPath: new(" ")},
		"a partial module": {Name: "x", SourceType: entities.SourceTypeBSR, Repository: "buf.build/acme"},
	} {
		require.ErrorIs(t, svc.ValidateCreateSource(&in), errs.ErrInvalidRequest, name)
	}
}

func TestUpdateSource(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "old", SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git", Token: new("secret"),
	})
	require.NoError(t, err)

	got, err := env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Name: new("new"), Token: new("")})
	require.NoError(t, err)
	assert.Equal(t, "new", got.Name)
	assert.Nil(t, got.Token, "an empty token removes it")

	_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: "missing", Name: new("x")})
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
}

func TestUpdateSource_Paths(t *testing.T) {
	t.Parallel()
	tests := map[string]struct{ update, want []string }{
		"left out":              {nil, []string{"gen", "pb"}},
		"cleared":               {[]string{}, nil},
		"nothing but blanks":    {[]string{"", "."}, nil},
		"written in other ways": {[]string{"./gen/", "gen", "api"}, []string{"gen", "api"}},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			env := newTestEnv(t)
			src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
				Name: "shop", SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git",
				ImportRoots: []string{"./gen", "", "pb"}, ExcludePrefixes: []string{"./gen", "", "pb"},
			})
			require.NoError(t, err)

			_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, ImportRoots: tt.update, ExcludePrefixes: tt.update})
			require.NoError(t, err)

			got, err := env.svc.GetSource(t.Context(), src.Id)
			require.NoError(t, err)
			assert.ElementsMatch(t, tt.want, got.ImportRoots)
			assert.ElementsMatch(t, tt.want, got.ExcludePrefixes)
		})
	}
}

func TestUpdateSource_ClearingNoPathsBuildsNothingAnew(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	env.backdateSchema(t, src.Id)

	_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, ImportRoots: []string{}, ExcludePrefixes: []string{""}})
	require.NoError(t, err)
	env.svc.catchUp(t.Context(), src.Id)

	assert.False(t, env.compiledSinceBackdate(t, src.Id))
}

func TestUpdateSource_WatchesAChangedPath(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	oldDir, newDir := t.TempDir(), t.TempDir()
	writeTree(t, oldDir, map[string]string{"shop.proto": orderV1})
	writeTree(t, newDir, map[string]string{"shop.proto": orderV2})
	src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "moved", SourceType: entities.SourceTypeLocal, LocalPath: &oldDir, WatcherEnabled: new(true),
	})
	require.NoError(t, err)
	require.Eventually(t, func() bool { return len(messageNames(env.svc, t, src.Id)) == 1 }, 10*time.Second, 10*time.Millisecond)

	_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, LocalPath: &newDir})
	require.NoError(t, err)

	assert.Equal(t, newDir, env.watcher.path(src.Id))
	require.Eventually(t, func() bool { return len(messageNames(env.svc, t, src.Id)) == 2 }, 10*time.Second, 10*time.Millisecond,
		"the files of the new directory are compiled")

	_, err = env.svc.SetEnabled(t.Context(), src.Id, false)
	require.NoError(t, err)
	_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, LocalPath: &oldDir})
	require.NoError(t, err)
	assert.False(t, env.watcher.isWatching(src.Id), "a disabled source is not watched")
}

func TestSetEnabled(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	_, err = env.svc.SetWatcher(t.Context(), src.Id, true)
	require.NoError(t, err)

	off, err := env.svc.SetEnabled(t.Context(), src.Id, false)
	require.NoError(t, err)
	assert.False(t, off.Enabled)
	assert.False(t, env.watcher.isWatching(src.Id))
	assert.Empty(t, messageNames(env.svc, t, src.Id), "a disabled source decodes nothing")

	on, err := env.svc.SetEnabled(t.Context(), src.Id, true)
	require.NoError(t, err)
	assert.True(t, on.Enabled)
	assert.True(t, env.watcher.isWatching(src.Id))
	assert.Equal(t, []string{"shop.Order"}, messageNames(env.svc, t, src.Id))

	_, err = env.svc.SetEnabled(t.Context(), "missing", true)
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
}

func TestSetWatcher(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	local, _ := env.createLocal(t, nil)
	gitSrc := env.createGit(t)

	got, err := env.svc.SetWatcher(t.Context(), local.Id, true)
	require.NoError(t, err)
	assert.True(t, got.WatcherEnabled)
	assert.True(t, env.watcher.isWatching(local.Id))

	_, err = env.svc.SetWatcher(t.Context(), local.Id, false)
	require.NoError(t, err)
	assert.False(t, env.watcher.isWatching(local.Id))

	_, err = env.svc.SetWatcher(t.Context(), gitSrc.Id, true)
	require.ErrorIs(t, err, errs.ErrInvalidRequest)

	_, err = env.svc.SetWatcher(t.Context(), "missing", true)
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
}

func TestSetWatcher_BuildsAMissingSchema(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	local, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})

	_, err := env.svc.SetWatcher(t.Context(), local.Id, true)

	require.NoError(t, err)
	require.Eventually(t, func() bool {
		ok, _ := env.svc.hasSchema(t.Context(), local.Id, LocalRevision)
		return ok
	}, 10*time.Second, 20*time.Millisecond)
}

func TestValidateLocalPath(t *testing.T) {
	t.Parallel()
	svc := newBareService()

	valid := t.TempDir()
	writeTree(t, valid, map[string]string{
		"test.proto":             `syntax = "proto3";`,
		"sub/nested.proto":       `syntax = "proto3";`,
		"readme.md":              "# readme",
		".git/hidden.proto":      "x",
		"node_modules/d/x.proto": "x",
	})
	got, err := svc.ValidateLocalPath(t.Context(), valid)
	require.NoError(t, err)
	assert.True(t, got.Valid)
	assert.Equal(t, 2, got.ProtoFileCount, ".git and node_modules are not counted")

	file, empty := filepath.Join(valid, "test.proto"), t.TempDir()
	closed := filepath.Join(t.TempDir(), "closed")
	require.NoError(t, os.Mkdir(closed, 0))
	for path, want := range map[string]string{
		"/nonexistent/xyz": "there is no directory /nonexistent/xyz",
		empty:              "there are no .proto files in " + empty,
		file:               file + " is a file: enter the directory that holds it",
		"proto":            "enter the full path of the directory: natscope does not know where proto begins",
		"~/proto":          "enter the full path of the directory: natscope does not know where ~/proto begins",
		closed:             "natscope may not read " + closed + ": give the user it runs as access",
	} {
		if path == closed && os.Geteuid() == 0 {
			continue // root may read every directory
		}
		got, err := svc.ValidateLocalPath(t.Context(), path)
		require.NoError(t, err)
		assert.Equal(t, &entities.LocalPathValidation{Error: &want}, got, path)
	}
}

func TestValidateRepository_AsksNobodyWithAPasswordInThePath(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	got, err := env.svc.ValidateRepository(t.Context(), entities.RepositoryProbe{SourceType: entities.SourceTypeGit, Repository: "https://bob:12/SECRET@host/x.git"})
	require.NoError(t, err)
	assert.False(t, got.Valid)
	assert.Contains(t, *got.Error, "%2F")
	assert.NotContains(t, *got.Error, "SECRET")
	assert.Empty(t, env.git.validated)
}

func TestValidateRepository(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	got, err := env.svc.ValidateRepository(t.Context(), entities.RepositoryProbe{SourceType: entities.SourceTypeGit, Repository: "https://example.com/x.git"})
	require.NoError(t, err)
	assert.True(t, got.Valid)
}

func TestListRevisions_UnknownSource(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	_, err := env.svc.ListRevisions(t.Context(), "missing")
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
}

func TestListTypes_MarksDependenciesAndKeepsComments(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": `syntax = "proto3";
package shop;
import "google/protobuf/timestamp.proto";
// A placed order.
message Order {
  google.protobuf.Timestamp at = 1; // When it was placed.
}
`})
	_, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	require.True(t, outcome.Valid, "diagnostics: %v", outcome.Diagnostics)

	types, err := env.svc.ListTypes(t.Context(), src.Id)
	require.NoError(t, err)
	byName := map[string]entities.SchemaType{}
	for _, ty := range types {
		byName[ty.FullName] = ty
	}
	assert.False(t, byName["shop.Order"].Dependency)
	assert.Equal(t, "A placed order.", byName["shop.Order"].Comment)
	assert.Equal(t, LocalRevision, byName["shop.Order"].SourceRevision)
	assert.True(t, byName["google.protobuf.Timestamp"].Dependency)

	desc, err := env.svc.DescribeType(t.Context(), src.Id, "", "shop.Order", true)
	require.NoError(t, err)
	assert.Equal(t, "When it was placed.", desc.Messages[0].Fields[0].Comment)
	assert.Equal(t, "google.protobuf.Timestamp", desc.Messages[1].FullName)

	_, err = env.svc.DescribeType(t.Context(), src.Id, "", "shop.Missing", false)
	require.ErrorIs(t, err, errs.ErrProtoTypeNotFound)
	_, err = env.svc.ListTypes(t.Context(), "missing")
	require.ErrorIs(t, err, errs.ErrMappingSourceNotFound)
}

func TestResolveDescriptorForMapping_PinnedSourceDisabled(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	got, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	pin := got.ActiveSchema.Fingerprint
	m := &entities.SubjectMapping{SourceID: src.Id, MessageType: "shop.Order", PinnedFingerprint: &pin}

	_, err = env.svc.resolveDescriptorForMapping(t.Context(), m)
	require.NoError(t, err)
	_, err = env.svc.SetEnabled(t.Context(), src.Id, false)
	require.NoError(t, err)
	_, err = env.svc.resolveDescriptorForMapping(t.Context(), m)
	require.ErrorIs(t, err, errs.ErrMappingSourceDisabled, "a pin does not bypass a disabled source")
}

func TestRecordCompile_OutlivesTheRequest(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src := env.createGit(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()

	env.svc.recordCompile(ctx, src.Id, &build{problem: "fetch timed out"})

	got, err := env.svc.GetSource(t.Context(), src.Id)
	require.NoError(t, err)
	require.NotNil(t, got.LastCompile)
	assert.Equal(t, new("fetch timed out"), got.LastCompile.Error)
}
