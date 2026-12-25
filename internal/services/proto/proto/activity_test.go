// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/storages/storagetest"

	mappingssvc "github.com/dmit-4884/natscope/internal/services/mappings"
)

func (e *testEnv) lastProblem(t *testing.T, sourceID string) string {
	t.Helper()
	src, err := e.svc.GetSource(t.Context(), sourceID)
	require.NoError(t, err)
	require.NotNil(t, src.LastCompile)
	if src.LastCompile.Error == nil {
		return ""
	}
	return *src.LastCompile.Error
}

func TestSelectRef_KeepsTheReasonOnTheSource(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.commit("bad", brokenProto)
	env.git.point("main", entities.RefKindBranch, "aaa")
	env.git.point("broken", entities.RefKindBranch, "bad")
	env.git.point("lost", entities.RefKindBranch, "not-there")
	src := env.createGit(t)
	_, _, err := env.svc.SelectRef(t.Context(), src.Id, "main")
	require.NoError(t, err)

	_, outcome, err := env.svc.SelectRef(t.Context(), src.Id, "broken")
	require.NoError(t, err)
	assert.False(t, outcome.Valid)
	assert.Equal(t, `the version "broken" does not compile`, env.lastProblem(t, src.Id))

	for _, ref := range []string{"nope", "lost"} {
		_, _, err = env.svc.SelectRef(t.Context(), src.Id, ref)
		require.ErrorIs(t, err, errs.ErrProtoRefNotFound)
		assert.Equal(t, `the version "`+ref+`" was not loaded: the repository has no such tag, branch, label or commit`, env.lastProblem(t, src.Id))
	}

	_, _, err = env.svc.SelectRef(t.Context(), src.Id, "main")
	require.NoError(t, err)
	assert.Empty(t, env.lastProblem(t, src.Id), "a stored schema takes the reason away as well")
}

func TestSelectRef_GoesOnWithoutTheCaller(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.point("main", entities.RefKindBranch, "aaa")
	src := env.createGit(t)
	resolving := &leavingGit{fakeGit: env.git}
	env.svc.gitFetcher = resolving
	ctx, leave := context.WithCancel(t.Context())
	resolving.leave = func() {
		assert.True(t, env.svc.Activity(src).Building)
		leave()
	}

	_, _, err := env.svc.SelectRef(ctx, src.Id, "main")

	require.NoError(t, err)
	assert.Equal(t, []string{"shop.Order"}, messageNames(env.svc, t, src.Id))
	assert.False(t, env.svc.Activity(src).Building)
}

// leavingGit makes the caller leave while a ref is looked up.
type leavingGit struct {
	*fakeGit
	leave func()
}

func (g *leavingGit) ResolveRef(ctx context.Context, url, ref string) (entities.ProtoRef, error) {
	g.leave()
	if ctx.Err() != nil {
		return entities.ProtoRef{}, ctx.Err()
	}
	return g.fakeGit.ResolveRef(ctx, url, ref)
}

func TestVersions_ChangeWithTheSources(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	last := env.svc.Versions()
	step := func(what string, sources, schemas bool) {
		t.Helper()
		now := env.svc.Versions()
		assert.Equal(t, sources, now.Sources != last.Sources, what)
		assert.Equal(t, schemas, now.Schemas != last.Schemas, what)
		last = now
	}

	src, dir := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	step("a new source", true, false)
	_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	step("a new schema", true, true)
	step("nothing", false, false)

	require.NoError(t, os.RemoveAll(dir))
	_, _, err = env.svc.RefreshSource(t.Context(), src.Id)
	require.ErrorContains(t, err, "there is no directory "+dir)
	assert.Equal(t, "there is no directory "+dir, env.lastProblem(t, src.Id))
	step("a build that failed", true, false)

	require.NoError(t, env.svc.DeleteSource(t.Context(), src.Id))
	step("a deleted source", true, true)
}

func TestLostToken_StopsTheSourceUntilItIsEnteredAgain(t *testing.T) {
	t.Parallel()
	vault := storagetest.NewVault()
	env := newTestEnvWithVault(t, vault)
	env.git.commit("aaa", orderV1)
	env.git.point("main", entities.RefKindBranch, "aaa")
	src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "private", SourceType: entities.SourceTypeGit, Repository: "https://example.com/shop.git", Token: new("t"),
	})
	require.NoError(t, err)
	_, _, err = env.svc.SelectRef(t.Context(), src.Id, "main")
	require.NoError(t, err)
	vault.Clear()

	_, _, err = env.svc.RefreshSource(t.Context(), src.Id)
	require.ErrorIs(t, err, errs.ErrProtoSourceSecretsMissing)
	assert.Contains(t, env.lastProblem(t, src.Id), "the access token of this source is lost")
	_, err = env.svc.ListRefs(t.Context(), src.Id)
	require.ErrorIs(t, err, errs.ErrProtoSourceSecretsMissing)
	probe := entities.RepositoryProbe{SourceType: entities.SourceTypeGit, Repository: src.Repository, SourceID: src.Id}
	checked, err := env.svc.ValidateRepository(t.Context(), probe)
	require.NoError(t, err)
	assert.False(t, checked.Valid)
	assert.Empty(t, env.git.validated)

	renamed, err := env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Name: new("renamed")})
	require.NoError(t, err)
	assert.True(t, renamed.SecretsMissing)
	removed, err := env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Token: new("")})
	require.NoError(t, err)
	assert.False(t, removed.SecretsMissing)
	_, _, err = env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
}

func TestCreateUploaded(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	create := func(upload entities.SchemaUpload) (*entities.ProtoSource, *entities.CompileOutcome) {
		src, outcome, err := env.svc.CreateUploaded(t.Context(), &entities.ProtoSourceCreate{Name: "up", SourceType: entities.SourceTypeUpload}, upload)
		require.NoError(t, err)
		return src, outcome
	}

	for name, upload := range map[string]entities.SchemaUpload{
		"broken":               uploadFiles(map[string]string{"shop.proto": brokenProto}),
		"without messages":     uploadFiles(map[string]string{"shop.proto": ""}),
		"empty descriptor set": {DescriptorSet: []byte{}},
	} {
		src, outcome := create(upload)
		assert.Nil(t, src, name)
		assert.False(t, outcome.Valid, name)
		assert.NotEmpty(t, outcome.Diagnostics, name)
	}
	all, err := env.svc.ListAllSources(t.Context())
	require.NoError(t, err)
	assert.Empty(t, all)

	src, outcome := create(uploadFiles(map[string]string{"shop.proto": orderV1}))
	require.NotNil(t, src)
	assert.True(t, outcome.Valid)
	assert.True(t, src.LastCompile.Ok)
	assert.Equal(t, []string{"shop.Order"}, messageNames(env.svc, t, src.Id))
	_, _, err = env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err, "the files are stored")
}

// oneMapping is a mappings service with a single mapping.
type oneMapping struct {
	mappingssvc.Service
	mapping *entities.SubjectMapping
}

func (m oneMapping) Get(context.Context, string) (*entities.SubjectMapping, error) {
	if m.mapping == nil {
		return nil, errs.ErrMappingNotFound
	}
	return m.mapping, nil
}

func TestMappingHealth_SaysWhatToDo(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	local, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	_, _, err := env.svc.RefreshSource(t.Context(), local.Id)
	require.NoError(t, err)
	git := env.createGit(t)
	off, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{Name: "off", SourceType: entities.SourceTypeUpload, Disabled: true})
	require.NoError(t, err)
	name := func(src *entities.ProtoSource) string { return `The proto source "` + src.Name + `"` }

	tests := map[string]struct {
		mapping *entities.SubjectMapping
		health  entities.MappingHealth
		detail  string
	}{
		"healthy":      {&entities.SubjectMapping{SourceID: local.Id, MessageType: "shop.Order"}, entities.MappingHealthOK, ""},
		"deleted":      {nil, entities.MappingHealthMappingMissing, "This mapping was deleted."},
		"no source":    {&entities.SubjectMapping{SourceID: "gone"}, entities.MappingHealthSourceMissing, "The proto source was deleted: pick another one."},
		"off":          {&entities.SubjectMapping{SourceID: off.Id}, entities.MappingHealthSourceDisabled, name(off) + " is off: turn it on in Settings, Proto Files."},
		"no version":   {&entities.SubjectMapping{SourceID: git.Id}, entities.MappingHealthSelectionMissing, name(git) + " has no compiled schema: pick a tag, branch or commit in Settings, Proto Files."},
		"pin is gone":  {&entities.SubjectMapping{SourceID: local.Id, PinnedFingerprint: new("0123456789abcdef")}, entities.MappingHealthDescriptorMissing, name(local) + " does not have the pinned schema version 0123456789ab any more: pick another version in the mapping."},
		"type is gone": {&entities.SubjectMapping{SourceID: local.Id, MessageType: "shop.Gone"}, entities.MappingHealthTypeMissing, name(local) + " has no message type shop.Gone: check the name, or bring the source up to date."},
	}
	for title, tt := range tests {
		env.svc.mappingsService = oneMapping{mapping: tt.mapping}
		got, err := env.svc.MappingHealth(t.Context(), []string{"m"})
		require.NoError(t, err)
		assert.Equal(t, []entities.SubjectMappingHealth{{Id: "m", Health: tt.health, Detail: tt.detail}}, got, title)
	}
}
