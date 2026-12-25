// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package filewatcher

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dmit-4884/natscope/internal/errs"
)

func startedService(t *testing.T) *Service {
	t.Helper()
	svc := New()
	require.NoError(t, svc.Start())
	t.Cleanup(svc.Stop)
	return svc
}

func writeFile(t *testing.T, path string) {
	t.Helper()
	require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o755))
	require.NoError(t, os.WriteFile(path, []byte("x"), 0o644))
}

// lookNow makes the search for a missing directory run without waiting for its interval.
func lookNow(t *testing.T, svc *Service, sourceID string) {
	t.Helper()
	require.Eventually(t, func() bool {
		svc.mu.Lock()
		defer svc.mu.Unlock()
		comeback := svc.entries[sourceID].comeback
		if comeback != nil {
			comeback.Reset(0)
		}
		return comeback != nil
	}, 3*time.Second, 5*time.Millisecond, "nothing looks for the directory of %s", sourceID)
}

// requireReported waits until a change of sourceID is noticed and skips the rest of its debounce time.
func requireReported(t *testing.T, svc *Service, sourceID, why string) {
	t.Helper()
	require.Eventually(t, func() bool { return changeNoticed(svc, sourceID) }, 3*time.Second, 5*time.Millisecond, why)
}

// changeNoticed reports whether a callback for sourceID is due, and takes it back.
func changeNoticed(svc *Service, sourceID string) bool {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	entry := svc.entries[sourceID]
	if entry.timer == nil {
		return false
	}
	entry.timer.Stop()
	entry.timer = nil
	return true
}

// watchedDirs returns the directories watched for sourceID and checks that the bookkeeping agrees with itself.
func watchedDirs(t *testing.T, svc *Service, sourceID string) []string {
	t.Helper()
	svc.mu.Lock()
	assert.ElementsMatch(t, keys(svc.sizes), keys(svc.dirMap))
	assert.ElementsMatch(t, svc.watcher.WatchList(), keys(svc.dirMap))
	svc.mu.Unlock()
	return dirsOf(svc, sourceID)
}

func dirsOf(svc *Service, sourceID string) []string {
	svc.mu.Lock()
	defer svc.mu.Unlock()
	var dirs []string
	for dir, sources := range svc.dirMap {
		if _, ok := sources[sourceID]; ok {
			dirs = append(dirs, dir)
		}
	}
	return dirs
}

func keys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for key := range m {
		out = append(out, key)
	}
	return out
}

func TestWatch_ADirectoryMissingAtTheStartIsWatchedOnceItAppears(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "later")
	svc := startedService(t)
	require.NoError(t, svc.Watch("src", dir))

	lookNow(t, svc, "src")
	time.Sleep(20 * time.Millisecond)
	assert.False(t, changeNoticed(svc, "src"), "the directory is not there yet")
	require.ErrorContains(t, svc.Err("src"), "the directory is not there")

	writeFile(t, filepath.Join(dir, "api", "a.proto"))
	lookNow(t, svc, "src")
	requireReported(t, svc, "src", "the directory appeared")
	require.NoError(t, svc.Err("src"))
	assert.ElementsMatch(t, []string{dir, filepath.Join(dir, "api")}, watchedDirs(t, svc, "src"))

	writeFile(t, filepath.Join(dir, "api", "b.proto"))
	requireReported(t, svc, "src", "a file changed in the directory that appeared")
}

func TestWatch_ARecreatedDirectoryIsWatchedAgain(t *testing.T) {
	t.Parallel()

	remove := func(t *testing.T, dir string) { require.NoError(t, os.RemoveAll(dir)) }
	rename := func(t *testing.T, dir string) { require.NoError(t, os.Rename(dir, dir+"-moved")) }
	tests := []struct {
		name string
		// gone is the directory that disappears, given the root and the directory of the source inside it.
		gone func(root, source string) string
		take func(t *testing.T, dir string)
	}{
		{"deleted", func(_, source string) string { return source }, remove},
		{"renamed", func(_, source string) string { return source }, rename},
		{"deleted with the directory above it", func(root, _ string) string { return filepath.Join(root, "team") }, remove},
		{"renamed with the directory above it", func(root, _ string) string { return filepath.Join(root, "team") }, rename},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			root := t.TempDir()
			source := filepath.Join(root, "team", "api")
			writeFile(t, filepath.Join(source, "v1", "a.proto"))
			svc := startedService(t)
			require.NoError(t, svc.Watch("whole", root))
			require.NoError(t, svc.Watch("api", source))

			tt.take(t, tt.gone(root, source))
			requireReported(t, svc, "api", "the directory disappeared")
			lookNow(t, svc, "api")

			writeFile(t, filepath.Join(source, "a.proto"))
			lookNow(t, svc, "api")
			requireReported(t, svc, "api", "the directory is back")
			require.Eventually(t, func() bool { return len(dirsOf(svc, "api")) == 1 }, 3*time.Second, 5*time.Millisecond)

			// Let the events of the new directory pass, so that the next one is the change below.
			time.Sleep(50 * time.Millisecond)
			changeNoticed(svc, "api")
			writeFile(t, filepath.Join(source, "b.proto"))
			requireReported(t, svc, "api", "a file changed in the directory that is back")
		})
	}
}

func TestWatch_BufConfigsCountAsChanges(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	svc := startedService(t)
	require.NoError(t, svc.Watch("src", dir))

	for _, name := range []string{"buf.yaml", "buf.work.yaml", "buf.lock"} {
		writeFile(t, filepath.Join(dir, name))
		requireReported(t, svc, "src", name+" appeared")
		time.Sleep(20 * time.Millisecond)
		changeNoticed(svc, "src")

		require.NoError(t, os.Remove(filepath.Join(dir, name)))
		requireReported(t, svc, "src", name+" is gone")
	}
	time.Sleep(20 * time.Millisecond)
	changeNoticed(svc, "src")

	writeFile(t, filepath.Join(dir, "buf.txt"))
	time.Sleep(50 * time.Millisecond)
	assert.False(t, changeNoticed(svc, "src"), "another file")
}

func TestWatch_LimitsTheFilesOfAllSourcesTogether(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	small, other, large := filepath.Join(root, "small"), filepath.Join(root, "other"), filepath.Join(root, "large")
	for _, path := range []string{
		filepath.Join(small, "sub", "a.proto"), // 2 with the folder
		filepath.Join(other, "a.proto"), filepath.Join(other, "b.proto"),
		filepath.Join(large, "a.proto"), filepath.Join(large, "b.txt"), filepath.Join(large, "c.proto"), filepath.Join(large, "d.proto"),
	} {
		writeFile(t, path)
	}
	svc := startedService(t)
	svc.budget = entriesUpTo(3)

	err := svc.Watch("large", large)
	require.ErrorIs(t, err, errs.ErrInvalidRequest)
	require.ErrorContains(t, err, "hold more than 3 files and folders, the most natscope can watch here")
	assert.Equal(t, err, svc.Err("large"))
	assert.Empty(t, watchedDirs(t, svc, "large"))
	require.NoError(t, svc.Err("unknown"))

	require.NoError(t, svc.Watch("small", small))
	require.NoError(t, svc.Err("small"))
	require.NoError(t, svc.Watch("same", small), "a directory counts once")
	require.NoError(t, svc.Watch("small", small), "the watch it replaces does not count")
	require.ErrorContains(t, svc.Watch("other", other), "hold more than 3", "the limit is for all sources together")

	svc.Unwatch("small")
	require.Error(t, svc.Watch("other", other), "another source still watches the directory")
	svc.Unwatch("same")
	require.NoError(t, svc.Watch("other", other))
	require.NoError(t, svc.Err("other"))
	assert.Equal(t, []string{other}, watchedDirs(t, svc, "other"))
}

func TestWatch_ReportsAFolderThatGrowsPastTheLimit(t *testing.T) {
	t.Parallel()
	dir := filepath.Join(t.TempDir(), "protos")
	writeFile(t, filepath.Join(dir, "a.proto"))
	staged := filepath.Join(t.TempDir(), "vendor")
	for _, name := range []string{"b.proto", "c.proto", "d.proto"} {
		writeFile(t, filepath.Join(staged, name))
	}
	svc := startedService(t)
	svc.budget = entriesUpTo(3)
	require.NoError(t, svc.Watch("src", dir))

	require.NoError(t, os.Rename(staged, filepath.Join(dir, "vendor")))
	require.Eventually(t, func() bool { return svc.Err("src") != nil }, 3*time.Second, 5*time.Millisecond)
	requireReported(t, svc, "src", "a folder appeared")
	assert.Equal(t, []string{dir}, watchedDirs(t, svc, "src"))

	require.NoError(t, os.RemoveAll(dir))
	require.Eventually(t, func() bool { return len(dirsOf(svc, "src")) == 0 }, 3*time.Second, 5*time.Millisecond)
	changeNoticed(svc, "src")
	require.ErrorContains(t, svc.Err("src"), "the directory is not there")
	writeFile(t, filepath.Join(dir, "a.proto"))
	lookNow(t, svc, "src")
	requireReported(t, svc, "src", "the directory is back")
	assert.NoError(t, svc.Err("src"), "the directory that is back fits")
}

func TestWatch_ReportsADirectoryTheSystemRefuses(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root may read every directory")
	}
	dir := t.TempDir()
	closed := filepath.Join(dir, "closed")
	writeFile(t, filepath.Join(closed, "a.proto"))
	require.NoError(t, os.Chmod(closed, 0))
	t.Cleanup(func() { _ = os.Chmod(closed, 0o755) })
	svc := startedService(t)

	require.NoError(t, svc.Watch("above", dir), "a folder inside that natscope may not read")
	assert.Equal(t, []string{dir}, watchedDirs(t, svc, "above"))

	err := svc.Watch("closed", closed)
	require.ErrorIs(t, err, errs.ErrInvalidRequest)
	require.ErrorContains(t, err, closed)
	assert.Equal(t, err, svc.Err("closed"))
	assert.Empty(t, watchedDirs(t, svc, "closed"))
}

func TestUnwatch_KeepsTheDirectoriesOfOtherSources(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	api, docs := filepath.Join(root, "api"), filepath.Join(root, "docs")
	writeFile(t, filepath.Join(api, "v1", "a.proto"))
	writeFile(t, filepath.Join(docs, "readme.txt"))
	svc := startedService(t)
	require.NoError(t, svc.Watch("whole", root))
	require.NoError(t, svc.Watch("api", api))

	svc.Unwatch("whole")
	assert.Empty(t, watchedDirs(t, svc, "whole"))
	assert.ElementsMatch(t, []string{api, filepath.Join(api, "v1")}, watchedDirs(t, svc, "api"))

	require.NoError(t, os.RemoveAll(filepath.Join(api, "v1")))
	require.Eventually(t, func() bool { return len(dirsOf(svc, "api")) == 1 }, 3*time.Second, 5*time.Millisecond)

	svc.Unwatch("api")
	assert.Empty(t, watchedDirs(t, svc, "api"))
	assert.Empty(t, svc.sizes)
}

// TestWatch_OthersDoNotWaitForALargeDirectory asks about one source again and again while another one gets a directory of
// many folders.
func TestWatch_OthersDoNotWaitForALargeDirectory(t *testing.T) {
	t.Parallel()
	large, small := t.TempDir(), t.TempDir()
	for i := range 3000 {
		require.NoError(t, os.Mkdir(filepath.Join(large, strconv.Itoa(i)), 0o755))
	}
	svc := startedService(t)
	require.NoError(t, svc.Watch("small", small))

	watched := make(chan struct{})
	go func() {
		defer close(watched)
		assert.NoError(t, svc.Watch("large", large))
	}()
	answers := 0
	for waiting := true; waiting; {
		select {
		case <-watched:
			waiting = false
		default:
			require.NoError(t, svc.Err("small"))
			answers++
			time.Sleep(time.Millisecond)
		}
	}
	assert.Greater(t, answers, 5, "the other source got an answer only once the large directory was watched")
	assert.Len(t, watchedDirs(t, svc, "large"), 3001)
}

// TestWatch_AFolderThatFillsUpGivesItsDescriptorsBack writes files into a watched folder until they are too many to watch.
func TestWatch_AFolderThatFillsUpGivesItsDescriptorsBack(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	growing, other := filepath.Join(root, "growing"), filepath.Join(root, "growing", "sub", "other")
	writeFile(t, filepath.Join(growing, "sub", "a.proto"))
	svc := startedService(t)
	svc.budget = entriesUpTo(40)
	require.NoError(t, svc.Watch("growing", growing))
	writeFile(t, filepath.Join(other, "a.proto"))
	require.NoError(t, svc.Watch("other", other))

	// Files that come and go take nothing for long.
	for i := range 100 {
		path := filepath.Join(growing, "sub", fmt.Sprintf("passing-%d.txt", i))
		writeFile(t, path)
		require.NoError(t, os.Remove(path))
	}
	time.Sleep(100 * time.Millisecond)
	require.NoError(t, svc.Err("growing"))

	var files []string
	for i := range 200 {
		files = append(files, filepath.Join(growing, "sub", fmt.Sprintf("%d.txt", i)))
		writeFile(t, files[i])
	}
	require.Eventually(t, func() bool { return svc.Err("growing") != nil }, 10*time.Second, 5*time.Millisecond)
	require.ErrorContains(t, svc.Err("growing"), "hold more than 40 files and folders")
	requireReported(t, svc, "growing", "the source tells that nobody watches it")
	assert.Empty(t, watchedDirs(t, svc, "growing"))
	require.EventuallyWithT(t, func(c *assert.CollectT) {
		held := 0
		for _, file := range files {
			if svc.watcher.Remove(file) == nil {
				held++
			}
		}
		assert.Zero(c, held, "files that still hold a descriptor")
	}, 10*time.Second, 200*time.Millisecond)

	require.NoError(t, svc.Err("other"))
	assert.Equal(t, []string{other}, watchedDirs(t, svc, "other"))
	for _, file := range files {
		require.NoError(t, os.Remove(file))
	}
	require.NoError(t, svc.Watch("growing", growing), "switched on again once it fits")
}
