// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

// TestImport changes one watched source, deletes another and adds one with an upload and an older version.
func TestImport(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	gone, dir := env.createLocal(t, map[string]string{"order.proto": orderV1})
	_, err := env.svc.SetWatcher(t.Context(), gone.Id, true)
	require.NoError(t, err)
	kept, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "kept", SourceType: entities.SourceTypeLocal, LocalPath: &dir, WatcherEnabled: new(true),
	})
	require.NoError(t, err)
	var reloads atomic.Int32
	env.svc.SetOnReloadCallback(func(int) { reloads.Add(1) })

	kept.WatcherEnabled = false
	added := entities.ProtoSourceNew(func(s *entities.ProtoSource) { s.Name, s.SourceType = "added", entities.SourceTypeUpload })
	built, err := env.svc.BuildUpload(t.Context(), added, uploadFiles(map[string]string{"shop.proto": orderV2}))
	require.NoError(t, err)
	older, err := env.svc.BuildUpload(t.Context(), added, uploadFiles(map[string]string{"shop.proto": orderV1}))
	require.NoError(t, err)

	finish, err := env.svc.Import(t.Context(), []entities.ProtoSourceImport{
		{Source: kept}, {Source: added, Upload: built, Versions: []*entities.ProtoDescriptor{older.Descriptor}},
	}, []string{gone.Id})
	require.NoError(t, err)
	assert.True(t, env.watcher.isWatching(gone.Id), "the watch ends after the commit")
	before := reloads.Load()

	assert.Empty(t, finish(t.Context()))
	assert.False(t, env.watcher.isWatching(gone.Id))
	assert.False(t, env.watcher.isWatching(kept.Id))
	assert.Greater(t, reloads.Load(), before)
	assert.Contains(t, messageNames(env.svc, t, kept.Id), "shop.Order", "a directory that is not watched is compiled once")
	assert.Contains(t, messageNames(env.svc, t, added.Id), "shop.Refund")
	stored, err := env.descriptors.GetByFingerprint(t.Context(), added.Id, older.Descriptor.Fingerprint)
	require.NoError(t, err)
	assert.Equal(t, older.Descriptor.Revision, stored.Revision)
	_, err = env.fileSets.Get(t.Context(), added.Id, built.Descriptor.Revision)
	require.NoError(t, err, "the files are kept for another compile")
	_, err = env.svc.GetSource(t.Context(), gone.Id)
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
}

// TestImport_TellsWhatWasNotFetched imports a Git source whose version is gone.
func TestImport_TellsWhatWasNotFetched(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	source := entities.ProtoSourceNew(func(s *entities.ProtoSource) { s.Name, s.Repository = "shop", "https://example.com/shop.git" })

	finish, err := env.svc.Import(t.Context(), []entities.ProtoSourceImport{{Source: source, Ref: "refs/tags/gone"}}, nil)
	require.NoError(t, err)
	notes := finish(t.Context())
	require.Len(t, notes, 1)
	assert.Equal(t, "shop", notes[0].Item)
	assert.Contains(t, notes[0].Text, "the version refs/tags/gone was not fetched")
}

func TestCheckVersion(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	built, err := env.svc.BuildUpload(t.Context(), &entities.ProtoSource{}, uploadFiles(map[string]string{"shop.proto": orderV2}))
	require.NoError(t, err)
	whole := func() *entities.ProtoDescriptor {
		return &entities.ProtoDescriptor{Revision: "r", Fingerprint: built.Descriptor.Fingerprint, DescriptorSet: built.Descriptor.DescriptorSet}
	}

	version := whole()
	require.NoError(t, env.svc.CheckVersion(version))
	assert.ElementsMatch(t, []string{"shop.Order", "shop.Refund"}, version.MessageTypes)
	assert.Equal(t, []string{"shop.proto"}, version.TargetFiles)

	damaged := whole()
	damaged.DescriptorSet = damaged.DescriptorSet[1:]
	require.ErrorIs(t, env.svc.CheckVersion(damaged), errs.ErrInvalidRequest)
	nameless := whole()
	nameless.Revision = ""
	require.ErrorIs(t, env.svc.CheckVersion(nameless), errs.ErrInvalidRequest)
}
