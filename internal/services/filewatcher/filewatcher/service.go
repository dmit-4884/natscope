// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package filewatcher

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"

	"github.com/altessa-s/go-atlas-core/runtime/panics"

	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protoutils"

	slogx "github.com/altessa-s/go-slogx"
	fwsvc "github.com/dmit-4884/natscope/internal/services/filewatcher"
)

const (
	debounceDuration = 500 * time.Millisecond

	// comebackInterval is how often a watch looks for a directory that is not there.
	comebackInterval = time.Second
)

// ErrNotStarted is returned by Watch before Start has created the watcher.
var ErrNotStarted = errors.New("filewatcher: not started")

type watchEntry struct {
	sourceID string
	// path is the directory as the source names it, dirPath the one fsnotify reports.
	path    string
	dirPath string
	timer   *time.Timer
	// comeback looks for a directory that is not there.
	comeback *time.Timer
	// err tells why changes go unnoticed.
	err error
}

// Service implements filewatcher.Service using fsnotify.
type Service struct {
	mu       sync.Mutex
	watcher  *fsnotify.Watcher
	entries  map[string]*watchEntry         // sourceID -> entry
	dirMap   map[string]map[string]struct{} // watched dir path -> IDs of the sources it belongs to
	sizes    map[string]int                 // watched dir path -> how many files and directories it held
	limit    int                            // files and directories all watches may cover together
	callback fwsvc.ChangeCallback
	logger   *slog.Logger
	stopCh   chan struct{}
	stopOnce sync.Once

	// ctx scopes fired callbacks; cancel fires on Stop.
	ctx    context.Context
	cancel context.CancelFunc
}

// New creates a new filewatcher service.
func New() *Service {
	ctx, cancel := context.WithCancel(context.Background())
	return &Service{
		entries: make(map[string]*watchEntry),
		dirMap:  make(map[string]map[string]struct{}),
		sizes:   make(map[string]int),
		limit:   watchLimit(),
		logger:  slog.Default().With(slogx.Module("service:filewatcher")),
		stopCh:  make(chan struct{}),
		ctx:     ctx,
		cancel:  cancel,
	}
}

// SetCallback sets the change notification callback.
func (s *Service) SetCallback(cb fwsvc.ChangeCallback) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.callback = cb
}

// Start initializes fsnotify and begins the event loop.
func (s *Service) Start() error {
	w, err := fsnotify.NewWatcher()
	if err != nil {
		return err
	}

	s.mu.Lock()
	s.watcher = w
	s.mu.Unlock()

	go s.loop(w)

	s.logger.Debug("filewatcher started")
	return nil
}

// Stop shuts down the watcher; safe to call more than once.
func (s *Service) Stop() {
	s.stopOnce.Do(func() {
		close(s.stopCh)
		s.cancel()
	})

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, entry := range s.entries {
		entry.stopTimers()
	}

	if s.watcher != nil {
		_ = s.watcher.Close()
	}

	s.logger.Debug("filewatcher stopped")
}

// Watch implements filewatcher.Service. A directory that does not exist, now or later, is watched once it appears.
func (s *Service) Watch(sourceID string, dirPath string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.watcher == nil {
		return ErrNotStarted
	}

	// Unwatch previous if exists
	if existing, ok := s.entries[sourceID]; ok {
		s.removeWatchLocked(existing)
	}

	entry := &watchEntry{sourceID: sourceID, path: dirPath}
	s.entries[sourceID] = entry
	if !s.watchRootLocked(entry) {
		return nil
	}
	return entry.err
}

// Err implements filewatcher.Service.
func (s *Service) Err(sourceID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if entry, ok := s.entries[sourceID]; ok {
		return entry.err
	}
	return nil
}

// watchRootLocked watches the directory of entry with everything under it, or waits for it to appear; found reports
// which.
func (s *Service) watchRootLocked(entry *watchEntry) (found bool) {
	entry.dirPath = watchRoot(entry.path)
	if info, err := os.Stat(entry.dirPath); err != nil || !info.IsDir() {
		s.awaitRootLocked(entry)
		return false
	}
	entry.err = nil
	s.watchTreeLocked(entry.dirPath, entry)
	return true
}

// awaitRootLocked looks for the missing directory of entry until it is there, then watches it and reports a change.
// The system announces a new directory only to a watch on its parent, which on macOS would open every file in there.
func (s *Service) awaitRootLocked(entry *watchEntry) {
	entry.err = errs.InvalidRequest("there is no directory %s: natscope goes on with it once it is back", entry.path)
	if entry.comeback != nil {
		entry.comeback.Stop()
	}
	entry.comeback = time.AfterFunc(comebackInterval, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.entries[entry.sourceID] == entry && s.ctx.Err() == nil && s.watchRootLocked(entry) {
			s.scheduleLocked(entry)
		}
	})
}

// watchTreeLocked watches root and the directories under it for entry, unless the watches would cover more than limit.
func (s *Service) watchTreeLocked(root string, entry *watchEntry) {
	dirs := collectDirs(root)
	total := 0
	for _, size := range s.sizes {
		total += size
	}
	for dir, size := range dirs {
		if _, watched := s.sizes[dir]; !watched {
			total += size
		}
	}
	if total > s.limit {
		entry.err = errs.InvalidRequest("the watched directories hold %d files and folders, and natscope can watch %d here: "+
			"pick a smaller directory, or turn the watcher off and refresh the source by hand", total, s.limit)
		s.logger.Warn("directory not watched",
			slog.String("source_id", entry.sourceID), slog.String("dir", root), slogx.Error(entry.err))
		return
	}
	for dir, size := range dirs {
		err := s.watchDirLocked(dir, size, entry.sourceID)
		// A folder inside that is gone or closed to natscope holds nothing the source reads.
		inside := dir != entry.dirPath && (errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission))
		if err != nil && !inside {
			entry.err = errs.InvalidRequest("the system does not let natscope watch %s (%v): "+
				"pick a smaller directory, or turn the watcher off and refresh the source by hand", dir, err)
		}
	}

	s.logger.Debug("watching directory",
		slog.String("source_id", entry.sourceID),
		slog.String("dir", root),
		slog.Int("dirs", len(dirs)))
}

// watchDirLocked watches dir for sourceID along with the sources that already watch it.
func (s *Service) watchDirLocked(dir string, size int, sourceID string) error {
	if err := s.watcher.Add(dir); err != nil {
		s.logger.Warn("failed to watch directory",
			slog.String("dir", dir),
			slogx.Error(err))
		return err
	}
	if s.dirMap[dir] == nil {
		s.dirMap[dir] = make(map[string]struct{})
		s.sizes[dir] = size
	}
	s.dirMap[dir][sourceID] = struct{}{}
	return nil
}

// Unwatch stops watching a directory.
func (s *Service) Unwatch(sourceID string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if entry, ok := s.entries[sourceID]; ok {
		s.removeWatchLocked(entry)
		delete(s.entries, sourceID)

		s.logger.Info("unwatched directory",
			slog.String("source_id", sourceID))
	}
}

func (s *Service) removeWatchLocked(entry *watchEntry) {
	entry.stopTimers()

	// Remove the dir watches no other source needs
	for dir, sources := range s.dirMap {
		delete(sources, entry.sourceID)
		if len(sources) == 0 {
			s.dropDirLocked(dir)
		}
	}
}

func (s *Service) dropDirLocked(dir string) {
	_ = s.watcher.Remove(dir) //nolint:errcheck // fsnotify removes the watch of a deleted directory by itself
	delete(s.dirMap, dir)
	delete(s.sizes, dir)
}

func (s *Service) loop(w *fsnotify.Watcher) {
	defer panics.Handle(s.ctx)
	for {
		select {
		case <-s.stopCh:
			return

		case event, ok := <-w.Events:
			if !ok {
				return
			}
			s.handleEvent(event)

		case err, ok := <-w.Errors:
			if !ok {
				return
			}
			s.logger.Warn("fsnotify error", slogx.Error(err))
		}
	}
}

func (s *Service) handleEvent(event fsnotify.Event) {
	switch {
	case strings.HasSuffix(event.Name, ".proto"), protoutils.IsBufConfig(filepath.Base(event.Name)):
		if event.Op&(fsnotify.Write|fsnotify.Create|fsnotify.Remove|fsnotify.Rename) == 0 {
			return
		}
		s.scheduleBySubpath(filepath.Dir(event.Name))

	case event.Op&fsnotify.Create != 0:
		// fsnotify is not recursive, so newly created/moved-in subtrees must be wired
		// up by hand.
		info, err := os.Stat(event.Name)
		if err != nil || !info.IsDir() {
			return
		}
		s.addSubtree(event.Name)
		s.scheduleBySubpath(event.Name)

	case event.Op&(fsnotify.Remove|fsnotify.Rename) != 0:
		// A watched directory may have disappeared together with its protos.
		s.mu.Lock()
		_, wasWatchedDir := s.dirMap[event.Name]
		s.mu.Unlock()
		if wasWatchedDir {
			s.removeSubtreeWatches(event.Name)
			s.scheduleBySubpath(filepath.Dir(event.Name))
		}
	}
}

// scheduleBySubpath (re)arms the debounce timer of every source dir belongs to.
func (s *Service) scheduleBySubpath(dir string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if sources, ok := s.dirMap[dir]; ok {
		for sourceID := range sources {
			if entry, ok := s.entries[sourceID]; ok {
				s.scheduleLocked(entry)
			}
		}
		return
	}
	// The path may be deeper than any known directory (a freshly created tree).
	for _, entry := range s.entriesAboveLocked(dir) {
		s.scheduleLocked(entry)
	}
}

func (e *watchEntry) stopTimers() {
	for _, timer := range []*time.Timer{e.timer, e.comeback} {
		if timer != nil {
			timer.Stop()
		}
	}
}

func (s *Service) scheduleLocked(entry *watchEntry) {
	if entry.timer != nil {
		entry.timer.Stop()
	}
	entry.timer = time.AfterFunc(debounceDuration, func() {
		s.fireCallback(entry.sourceID)
	})
}

// holds reports whether path is dir or lies under it.
func holds(dir, path string) bool {
	return path == dir || strings.HasPrefix(path, dir+string(filepath.Separator))
}

// entriesAboveLocked returns the sources whose root is dir or holds it.
func (s *Service) entriesAboveLocked(dir string) []*watchEntry {
	var above []*watchEntry
	for _, e := range s.entries {
		if holds(e.dirPath, dir) {
			above = append(above, e)
		}
	}
	return above
}

// addSubtree wires a newly created directory (and its children) into the
// watcher under every source that holds it.
func (s *Service) addSubtree(root string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for _, owner := range s.entriesAboveLocked(root) {
		s.watchTreeLocked(root, owner)
	}
}

// removeSubtreeWatches drops dirMap entries (and watches) under a removed or renamed dir. The sources whose directory
// went with it wait for that to come back.
func (s *Service) removeSubtreeWatches(root string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for d := range s.dirMap {
		if holds(root, d) {
			s.dropDirLocked(d)
		}
	}
	for _, entry := range s.entries {
		if holds(root, entry.dirPath) {
			s.awaitRootLocked(entry)
			s.scheduleLocked(entry)
		}
	}
}

func (s *Service) fireCallback(sourceID string) {
	defer panics.Handle(s.ctx)

	s.mu.Lock()
	cb := s.callback
	s.mu.Unlock()
	if cb == nil {
		return
	}
	s.logger.Info("proto source changed, triggering recompile", slog.String("source_id", sourceID))
	cb(s.ctx, sourceID)
}

// watchRoot returns the path fsnotify names the events under path with: cleaned, and followed when it is a symlink,
// which a directory walk does not do.
func watchRoot(path string) string {
	path = filepath.Clean(path)
	info, err := os.Lstat(path)
	if err != nil || info.Mode()&os.ModeSymlink == 0 {
		return path
	}
	if resolved, err := filepath.EvalSymlinks(path); err == nil {
		return resolved
	}
	return path
}

// collectDirs returns root and every directory under it, for recursive watching, with the number of files and
// directories each one holds. Version control data and installed packages are left out.
func collectDirs(root string) map[string]int {
	dirs := make(map[string]int)
	//nolint:errcheck // the walk goes on past what it cannot read
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if parent := filepath.Dir(path); path != root {
			dirs[parent]++
		}
		if d.IsDir() {
			if d.Name() == ".git" || d.Name() == "node_modules" {
				return filepath.SkipDir
			}
			dirs[path] = 0
		}
		return nil
	})
	return dirs
}

var _ fwsvc.Service = (*Service)(nil)
