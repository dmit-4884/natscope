// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/entities"

	gitfetchersvc "github.com/dmit-4884/natscope/internal/services/gitfetcher"
)

// silentGit is a server that takes the request for files and never answers.
type silentGit struct {
	*fakeGit
	asked chan struct{}
}

func (g *silentGit) Fetch(ctx context.Context, _ string, _ entities.ProtoRef) (*gitfetchersvc.FetchResult, error) {
	close(g.asked)
	<-ctx.Done()
	return nil, ctx.Err()
}

// slowWatcher does not get to the end of a directory before release.
type slowWatcher struct {
	fakeWatcher
	dir     string
	release chan struct{}
}

func (w *slowWatcher) Watch(sourceID, dirPath string) error {
	if dirPath == w.dir {
		<-w.release
	}
	return w.fakeWatcher.Watch(sourceID, dirPath)
}

func TestStart_WaitsForNoDirectory(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	watcher := &slowWatcher{release: make(chan struct{})}
	env.svc.fileWatcher = watcher
	var sources []*entities.ProtoSource
	for i, name := range []string{"slow", "quick"} {
		dir := t.TempDir()
		writeTree(t, dir, map[string]string{"shop.proto": orderV1})
		src, err := env.svc.CreateSource(t.Context(), &entities.ProtoSourceCreate{Name: name, SourceType: entities.SourceTypeLocal, LocalPath: &dir})
		require.NoError(t, err)
		_, err = env.sources.Update(t.Context(), src.Id, func(src *entities.ProtoSource) { src.WatcherEnabled = true })
		require.NoError(t, err)
		if i == 0 {
			watcher.dir = dir
		}
		sources = append(sources, src)
	}
	built := func(src *entities.ProtoSource) bool {
		ok, err := env.svc.hasSchema(t.Context(), src.Id, LocalRevision)
		return err == nil && ok
	}

	started := make(chan struct{})
	go func() {
		defer close(started)
		env.svc.Start(t.Context())
	}()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		close(watcher.release)
		t.Fatal("the start waits for a directory")
	}
	require.Eventually(t, func() bool { return built(sources[1]) }, 5*time.Second, 5*time.Millisecond, "the other source does not wait either")
	assert.False(t, built(sources[0]))

	close(watcher.release)
	require.Eventually(t, func() bool { return built(sources[0]) }, 5*time.Second, 5*time.Millisecond)
	assert.True(t, watcher.isWatching(sources[0].Id))
}

func TestStop_CallsOffWhatRuns(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	env.git.commit("aaa", orderV1)
	env.git.point("main", entities.RefKindBranch, "aaa")
	src := env.createGit(t)
	git := &silentGit{fakeGit: env.git, asked: make(chan struct{})}
	env.svc.gitFetcher = git

	loaded := make(chan error, 1)
	go func() {
		_, _, err := env.svc.SelectRef(t.Context(), src.Id, "main")
		loaded <- err
	}()
	<-git.asked
	inBackground := make(chan struct{})
	env.svc.background.run(func(ctx context.Context) {
		<-ctx.Done()
		time.Sleep(20 * time.Millisecond)
		close(inBackground)
	})

	env.svc.Stop(t.Context())

	select {
	case <-inBackground:
	default:
		t.Error("Stop did not wait for the work in the background")
	}
	select {
	case err := <-loaded:
		require.ErrorIs(t, err, context.Canceled)
	case <-time.After(5 * time.Second):
		t.Fatal("the version still loads")
	}
	stored, err := env.svc.GetSource(t.Context(), src.Id)
	require.NoError(t, err)
	assert.Nil(t, stored.LastCompile, "the end of the program is no failure of the source")

	env.svc.background.run(func(context.Context) { t.Error("work began after the stop") })
	time.Sleep(20 * time.Millisecond)
}

func TestStop_LeavesBehindWorkThatDoesNotEnd(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t)
	release := make(chan struct{})
	defer close(release)
	env.svc.background.run(func(context.Context) { <-release })
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()

	started := time.Now()
	env.svc.Stop(ctx)
	assert.Less(t, time.Since(started), time.Second)
}
