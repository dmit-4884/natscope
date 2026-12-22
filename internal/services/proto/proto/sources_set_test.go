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

func TestCreateSources_CreatesAllOrNone(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	dir := t.TempDir()
	watched := func(name string) *entities.ProtoSourceCreate {
		return &entities.ProtoSourceCreate{Name: name, SourceType: entities.SourceTypeLocal, LocalPath: &dir, WatcherEnabled: new(true)}
	}

	tests := map[string]struct {
		set  []*entities.ProtoSourceCreate
		want error
	}{
		"a malformed source": {set: []*entities.ProtoSourceCreate{watched("a"), {Name: "b", SourceType: entities.SourceTypeLocal}}, want: errs.ErrInvalidRequest},
		"a repeated name":    {set: []*entities.ProtoSourceCreate{watched("a"), watched("a")}, want: errs.ErrProtoSourceNameAlreadyInUse},
	}
	for name, tt := range tests {
		_, err := env.svc.CreateSources(t.Context(), tt.set)
		require.ErrorIs(t, err, tt.want, name)
	}
	all, err := env.svc.ListAllSources(t.Context())
	require.NoError(t, err)
	assert.Empty(t, all)

	off := watched("off")
	off.Disabled = true
	created, err := env.svc.CreateSources(t.Context(), []*entities.ProtoSourceCreate{watched("on"), off})
	require.NoError(t, err)
	require.Len(t, created, 2)
	assert.True(t, created[0].Enabled)
	assert.True(t, env.watcher.isWatching(created[0].Id))
	assert.False(t, created[1].Enabled)
	assert.False(t, env.watcher.isWatching(created[1].Id), "a disabled source is watched once it is enabled")
}

func TestReplaceSources_DropsWhatTheServiceHoldsForTheOldOnes(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	old, dir := env.createLocal(t, map[string]string{"order.proto": orderV1})
	_, _, err := env.svc.RefreshSource(t.Context(), old.Id)
	require.NoError(t, err)
	_, err = env.svc.SetWatcher(t.Context(), old.Id, true)
	require.NoError(t, err)
	require.Contains(t, messageNames(env.svc, t, old.Id), "shop.Order")
	var reloads atomic.Int32
	env.svc.SetOnReloadCallback(func(int) { reloads.Add(1) })

	next := []*entities.ProtoSourceCreate{{Name: old.Name, SourceType: entities.SourceTypeLocal, LocalPath: &dir}}
	_, err = env.svc.ReplaceSources(t.Context(), append(next, &entities.ProtoSourceCreate{Name: " "}))
	require.ErrorIs(t, err, errs.ErrInvalidRequest)
	assert.True(t, env.watcher.isWatching(old.Id), "a refused set changes nothing")

	created, err := env.svc.ReplaceSources(t.Context(), next)
	require.NoError(t, err)
	require.Len(t, created, 1)
	assert.NotEqual(t, old.Id, created[0].Id)
	assert.False(t, env.watcher.isWatching(old.Id))
	assert.Positive(t, reloads.Load())
	_, err = env.svc.GetSource(t.Context(), old.Id)
	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
}
