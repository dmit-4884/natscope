// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
)

func (w *fakeWatcher) fail(err error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.err = err
}

func TestSetWatcher_ADisabledSourceIsWatchedOnceEnabled(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, dir := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	_, err := env.svc.SetEnabled(t.Context(), src.Id, false)
	require.NoError(t, err)

	got, err := env.svc.SetWatcher(t.Context(), src.Id, true)
	require.NoError(t, err)
	assert.True(t, got.WatcherEnabled)
	assert.False(t, env.watcher.isWatching(src.Id))

	_, err = env.svc.SetEnabled(t.Context(), src.Id, true)
	require.NoError(t, err)
	assert.Equal(t, dir, env.watcher.path(src.Id))
	require.Eventually(t, func() bool {
		ok, err := env.svc.hasSchema(t.Context(), src.Id, LocalRevision)
		return err == nil && ok
	}, 5*time.Second, 5*time.Millisecond, "the schema of the files already there")
}

// TestSources_ADirectoryThatCannotBeWatchedKeepsTheWatcherOn asks for the watcher in each way there is.
func TestSources_ADirectoryThatCannotBeWatchedKeepsTheWatcherOn(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	switched, dir := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	env.watcher.fail(errs.InvalidRequest("too many files"))

	created, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{
		Name: "created", SourceType: entities.SourceTypeLocal, LocalPath: &dir, WatcherEnabled: new(true),
	})
	require.NoError(t, err)
	switched, err = env.svc.SetWatcher(t.Context(), switched.Id, true)
	require.NoError(t, err)

	for name, src := range map[string]*entities.ProtoSource{"created": created, "switched": switched} {
		assert.True(t, src.WatcherEnabled, name)
		stored, err := env.svc.GetSource(t.Context(), src.Id)
		require.NoError(t, err)
		assert.True(t, stored.WatcherEnabled, name)
		assert.Equal(t, "too many files", env.svc.Activity(stored).WatchProblem, name)
	}
}

func TestActivity_TellsWhyChangesGoUnnoticed(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	env.watcher.fail(errs.InvalidRequest("too many files"))
	assert.Empty(t, env.svc.Activity(src).WatchProblem, "the watcher is off")

	src.WatcherEnabled = true
	assert.Equal(t, "too many files", env.svc.Activity(src).WatchProblem)
	env.watcher.fail(nil)
	assert.Empty(t, env.svc.Activity(src).WatchProblem)
}

// healingWatcher stands for a directory that fits by the time of the next try.
type healingWatcher struct{ fakeWatcher }

func (w *healingWatcher) Watch(sourceID, dirPath string) error {
	w.fail(nil)
	return w.fakeWatcher.Watch(sourceID, dirPath)
}

func TestCompileLocal_TriesAFailedWatchAgain(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, dir := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	src, err := env.sources.Update(t.Context(), src.Id, func(src *entities.ProtoSource) { src.WatcherEnabled = true })
	require.NoError(t, err)
	watcher := &healingWatcher{}
	watcher.fail(errs.InvalidRequest("too many files"))
	env.svc.fileWatcher = watcher

	_, err = env.svc.compileLocal(t.Context(), src.Id, false)

	require.NoError(t, err)
	assert.Empty(t, env.svc.Activity(src).WatchProblem)
	assert.Equal(t, dir, watcher.path(src.Id))
}

// movingWatcher runs move while the first Watch goes on.
type movingWatcher struct {
	fakeWatcher
	once sync.Once
	move func()
}

func (w *movingWatcher) Watch(sourceID, dirPath string) error {
	w.once.Do(w.move)
	return w.fakeWatcher.Watch(sourceID, dirPath)
}

func TestSetWatcher_FollowsASourceThatMovesMeanwhile(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	newDir := t.TempDir()
	writeTree(t, newDir, map[string]string{"shop.proto": orderV2})
	var moving sync.WaitGroup
	watcher := &movingWatcher{move: func() {
		moving.Go(func() {
			_, err := env.svc.UpdateSource(t.Context(), &entities.ProtoSourceUpdate{Id: src.Id, LocalPath: &newDir})
			assert.NoError(t, err)
		})
		assert.Eventually(t, func() bool {
			stored, err := env.sources.Get(t.Context(), src.Id)
			return err == nil && *stored.LocalPath == newDir
		}, 5*time.Second, time.Millisecond)
	}}
	env.svc.fileWatcher = watcher

	_, err := env.svc.SetWatcher(t.Context(), src.Id, true)
	require.NoError(t, err)
	moving.Wait()

	assert.Equal(t, newDir, watcher.path(src.Id))
	require.Eventually(t, func() bool { return len(messageNames(env.svc, t, src.Id)) == 2 }, 5*time.Second, 5*time.Millisecond)
}
