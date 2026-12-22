// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	sourcesstorage "github.com/dmit-4884/natscope/internal/storages/proto/sources"
)

func TestRefreshSource_KeepsWhatWasChosenSinceItStarted(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.commit("bbb", orderV2)
	env.git.point("release", entities.RefKindTag, "bbb")
	env.git.point("release", entities.RefKindBranch, "aaa")
	src := env.createGit(t)
	branch, _, err := env.svc.SelectRef(t.Context(), src.Id, "refs/heads/release")
	require.NoError(t, err)
	require.Equal(t, "aaa", branch.ActiveSchema.Revision)
	_, _, err = env.svc.SelectRef(t.Context(), src.Id, "refs/tags/release")
	require.NoError(t, err)

	got, _, err := env.svc.switchRef(t.Context(), src.Id, *branch.SelectedRef, branch)
	require.NoError(t, err)
	assert.Equal(t, entities.RefKindTag, got.SelectedRef.Kind, "a tag with the name of the branch")

	tag, err := env.svc.GetSource(t.Context(), src.Id)
	require.NoError(t, err)
	_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, Repository: new("https://example.com/fork.git")})
	require.NoError(t, err)
	got, _, err = env.svc.switchRef(t.Context(), src.Id, entities.ProtoRef{Name: "release", Kind: entities.RefKindTag, Revision: "aaa"}, tag)
	require.NoError(t, err)
	assert.Equal(t, "bbb", got.SelectedRef.Revision, "the commit of another repository")
}

func TestRefreshSource_UploadKeepsASchemaThatCameWhileItWaited(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src := env.createUpload(t)
	_, _, err := env.svc.UploadSchema(t.Context(), src.Id, uploadFiles(map[string]string{"shop.proto": orderV1}))
	require.NoError(t, err)

	unlock, err := env.svc.compileLocks.Lock(t.Context(), src.Id)
	require.NoError(t, err)
	refreshed := make(chan error, 1)
	go func() {
		_, _, refreshErr := env.svc.RefreshSource(t.Context(), src.Id)
		refreshed <- refreshErr
	}()
	time.Sleep(50 * time.Millisecond)
	b, fileSet, err := env.svc.buildUpload(t.Context(), src, uploadFiles(map[string]string{"shop.proto": orderV2}))
	require.NoError(t, err)
	require.NoError(t, env.svc.install(t.Context(), src.Id, b, fileSet, nil))
	unlock()
	require.NoError(t, <-refreshed)

	got, err := env.svc.GetSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Equal(t, b.schema.Revision, got.ActiveSchema.Revision)
	assert.ElementsMatch(t, []string{"shop.Order", "shop.Refund"}, messageNames(env.svc, t, src.Id))
}

func TestSelectRef_CompilesAStoredRevisionUnderNewSettings(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.point("v1", entities.RefKindTag, "aaa")
	src := env.createGit(t)
	_, _, err := env.svc.SelectRef(t.Context(), src.Id, "v1")
	require.NoError(t, err)
	_, err = env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, ExcludePrefixes: []string{"shop.proto"}})
	require.NoError(t, err)

	_, outcome, err := env.svc.SelectRef(t.Context(), src.Id, "v1")

	require.NoError(t, err)
	assert.False(t, outcome.Valid, "the excluded file leaves nothing to compile")
	assert.Equal(t, 1, env.git.fetchCount(), "the stored files are compiled")
}

// brokenSources fails every update of a source.
type brokenSources struct {
	sourcesstorage.Storage
	err error
}

func (b brokenSources) Update(context.Context, string, func(*entities.ProtoSource)) (*entities.ProtoSource, error) {
	return nil, b.err
}

func TestASchemaThatCannotBeActivatedIsAnError(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.commit("bbb", orderV2)
	env.git.point("v1", entities.RefKindTag, "aaa")
	env.git.point("v2", entities.RefKindTag, "bbb")
	gitSource := env.createGit(t)
	for _, ref := range []string{"v2", "v1"} {
		_, _, err := env.svc.SelectRef(t.Context(), gitSource.Id, ref)
		require.NoError(t, err)
	}
	upload := env.createUpload(t)
	local, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})

	full := errors.New("disk is full")
	env.svc.sourcesStorage = brokenSources{Storage: env.sources, err: full}

	_, _, err := env.svc.SelectRef(t.Context(), gitSource.Id, "v2")
	require.ErrorIs(t, err, full, "a revision that is stored already")
	_, _, err = env.svc.UploadSchema(t.Context(), upload.Id, uploadFiles(map[string]string{"shop.proto": orderV1}))
	require.ErrorIs(t, err, full)
	_, _, err = env.svc.RefreshSource(t.Context(), local.Id)
	require.ErrorIs(t, err, full)

	got, err := env.svc.GetSource(t.Context(), gitSource.Id)
	require.NoError(t, err)
	assert.Equal(t, "v1", got.SelectedRef.Name)
}

func TestCatchUp_ActivatesASchemaThatWasOnlyStored(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, dir := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	_, _, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	writeTree(t, dir, map[string]string{"shop.proto": orderV2})
	env.svc.sourcesStorage = brokenSources{Storage: env.sources, err: errors.New("disk is full")}
	_, _, err = env.svc.RefreshSource(t.Context(), src.Id)
	require.Error(t, err)
	env.svc.sourcesStorage = env.sources

	env.svc.catchUp(t.Context(), src.Id)

	got, err := env.svc.GetSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.EqualValues(t, 2, got.ActiveSchema.MessageCount)
}

func TestValidateUpload(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src := env.createUpload(t)
	_, _, err := env.svc.UploadSchema(t.Context(), src.Id, uploadFiles(map[string]string{"shop.proto": orderV1}))
	require.NoError(t, err)
	stored, err := env.svc.GetSource(t.Context(), src.Id)
	require.NoError(t, err)
	schema, err := env.descriptors.Get(t.Context(), src.Id, stored.ActiveSchema.Revision)
	require.NoError(t, err)

	excluding := &entities.ProtoSourceCreate{ExcludePrefixes: []string{"old"}}
	mixed := uploadFiles(map[string]string{"shop.proto": orderV1, "old/shop.proto": brokenProto})
	tests := []struct {
		name   string
		in     *entities.ProtoSourceCreate
		upload entities.SchemaUpload
		want   string
	}{
		{"files", &entities.ProtoSourceCreate{}, uploadFiles(map[string]string{"shop.proto": orderV2}), ""},
		{"a descriptor set", &entities.ProtoSourceCreate{}, entities.SchemaUpload{DescriptorSet: schema.DescriptorSet}, ""},
		{"a broken file that is excluded", excluding, mixed, ""},
		{"a broken file", &entities.ProtoSourceCreate{}, mixed, "old/shop.proto"},
		{"a broken descriptor set", &entities.ProtoSourceCreate{}, entities.SchemaUpload{DescriptorSet: []byte("nope")}, "not a valid descriptor set"},
		{"nothing", &entities.ProtoSourceCreate{}, entities.SchemaUpload{}, "no files uploaded"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := env.svc.ValidateUpload(t.Context(), tt.in, tt.upload)
			if tt.want == "" {
				require.NoError(t, err)
				return
			}
			require.ErrorIs(t, err, errs.ErrInvalidRequest)
			require.ErrorContains(t, err, tt.want)
		})
	}

	after, err := env.svc.GetSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Equal(t, stored, after, "nothing is stored")
}
