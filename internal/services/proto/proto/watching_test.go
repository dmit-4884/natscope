// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	sourcessqlite "github.com/dmit-4884/natscope/internal/storages/proto/sources/sqlite"
)

func (w *fakeWatcher) fail(err error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.err = err
}

func warnings(diags []entities.CompileDiagnostic) []string {
	var out []string
	for _, d := range diags {
		if d.Severity == entities.DiagnosticWarning {
			out = append(out, d.Message)
		}
	}
	return out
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

func TestSetWatcher_ADirectoryThatCannotBeWatchedChangesNothing(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	reason := errs.InvalidRequest("too many files")
	env.watcher.fail(reason)

	_, err := env.svc.SetWatcher(t.Context(), src.Id, true)

	require.Equal(t, reason, err)
	assert.False(t, env.watcher.isWatching(src.Id))
	stored, err := env.svc.GetSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.False(t, stored.WatcherEnabled)

	_, err = env.sources.Update(t.Context(), src.Id, func(src *entities.ProtoSource) { src.WatcherEnabled = true })
	require.NoError(t, err)
	_, err = env.svc.SetWatcher(t.Context(), src.Id, true)
	require.Equal(t, reason, err)
	assert.True(t, env.watcher.isWatching(src.Id), "the watcher keeps the reason of a source that has it on")
}

// deletingWatcher deletes the source it is told to watch.
type deletingWatcher struct {
	fakeWatcher
	sources *sourcessqlite.Storage
}

func (w *deletingWatcher) Watch(sourceID, dirPath string) error {
	return errors.Join(w.fakeWatcher.Watch(sourceID, dirPath), w.sources.Delete(context.Background(), sourceID))
}

func TestSetWatcher_AChangeThatIsNotSavedStopsTheWatch(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	watcher := &deletingWatcher{sources: env.sources}
	env.svc.fileWatcher = watcher

	_, err := env.svc.SetWatcher(t.Context(), src.Id, true)

	require.ErrorIs(t, err, errs.ErrProtoSourceNotFound)
	assert.False(t, watcher.isWatching(src.Id))
}

func TestCompileLocal_WarnsWhileChangesGoUnnoticed(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	src, _ := env.createLocal(t, map[string]string{"shop.proto": orderV1})
	lastWarnings := func() []string {
		stored, err := env.svc.GetSource(t.Context(), src.Id)
		require.NoError(t, err)
		require.NotNil(t, stored.LastCompile)
		return warnings(stored.LastCompile.Diagnostics)
	}

	env.watcher.fail(errs.InvalidRequest("too many files"))
	_, outcome, err := env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Empty(t, warnings(outcome.Diagnostics), "the watcher is off")

	src, err = env.sources.Update(t.Context(), src.Id, func(src *entities.ProtoSource) { src.WatcherEnabled = true })
	require.NoError(t, err)
	env.svc.catchUp(t.Context(), src.Id)
	want := []string{"file changes go unnoticed: too many files"}
	assert.Equal(t, want, lastWarnings(), "the same files are compiled again for the warning")
	_, outcome, err = env.svc.RefreshSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Equal(t, want, warnings(outcome.Diagnostics))

	env.watcher.fail(nil)
	env.svc.catchUp(t.Context(), src.Id)
	assert.Empty(t, lastWarnings(), "the same files are compiled again to take the warning back")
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

	outcome, err := env.svc.compileLocal(t.Context(), src.Id, false)

	require.NoError(t, err)
	assert.Empty(t, warnings(outcome.Diagnostics))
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
