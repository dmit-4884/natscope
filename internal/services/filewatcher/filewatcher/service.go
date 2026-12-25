// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package filewatcher

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/fsnotify/fsnotify"

	"github.com/altessa-s/go-atlas-core/runtime/panics"

	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protosource"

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

// strayDelay is the wait before the last of the strays is released: fsnotify watches a file right after it has reported it.
const strayDelay = 100 * time.Millisecond

// watchBudget is what the watches take from the system and how much of it there is.
type watchBudget struct {
	// limit is what all watches may cost together.
	limit int
	// directory is the cost of a watched directory, entry that of each file and directory in it.
	directory, entry int
	// things names what is counted.
	things string
}

func (b watchBudget) exceeded() error {
	return errs.InvalidRequest("the watched directories hold more than %d %s, the most natscope can watch here: "+
		"pick a smaller directory, or turn the watcher off and refresh the source by hand", b.limit, b.things)
}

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
	sizes    map[string]int                 // watched dir path -> what its watch costs, or more after files have left
	cost     int                            // the sum of sizes
	budget   watchBudget
	strays   []string // files the system may still watch although their directory is not watched any more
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
		budget:  systemBudget(),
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

// Watch implements filewatcher.Service. A directory that does not exist, now or later, is watched once it appears. The
// directory is read without the lock, so a large or slow one keeps no other source waiting.
func (s *Service) Watch(sourceID string, dirPath string) error {
	s.mu.Lock()
	if s.watcher == nil {
		s.mu.Unlock()
		return ErrNotStarted
	}
	// Unwatch previous if exists
	if existing, ok := s.entries[sourceID]; ok {
		s.removeWatchLocked(existing)
	}
	entry := &watchEntry{sourceID: sourceID, path: dirPath}
	s.entries[sourceID] = entry
	s.mu.Unlock()

	if !s.watchRoot(entry) {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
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

// watchRoot watches the directory of entry with everything under it, or waits for it to appear; found reports which.
func (s *Service) watchRoot(entry *watchEntry) (found bool) {
	dir := rootOf(entry.path)
	info, err := os.Stat(dir)
	found = err == nil && info.IsDir()

	s.mu.Lock()
	entry.dirPath, entry.err = dir, nil
	if !found && s.isCurrentLocked(entry) {
		s.awaitRootLocked(entry)
	}
	s.mu.Unlock()

	if found {
		s.watchTree(dir, entry)
	}
	return found
}

// isCurrentLocked reports whether entry is still the watch of its source.
func (s *Service) isCurrentLocked(entry *watchEntry) bool {
	return s.entries[entry.sourceID] == entry && s.ctx.Err() == nil
}

// awaitRootLocked looks for the missing directory of entry until it is there, then watches it and reports a change.
// The system announces a new directory only to a watch on its parent, which on macOS would open every file in there.
func (s *Service) awaitRootLocked(entry *watchEntry) {
	entry.err = errs.InvalidRequest("the directory is not there, and natscope goes on once it is back")
	if entry.comeback != nil {
		entry.comeback.Stop()
	}
	entry.comeback = time.AfterFunc(comebackInterval, func() {
		defer panics.Handle(s.ctx)
		s.mu.Lock()
		current := s.isCurrentLocked(entry)
		s.mu.Unlock()
		if !current || !s.watchRoot(entry) {
			return
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.isCurrentLocked(entry) {
			s.scheduleLocked(entry)
		}
	})
}

// watchTree watches root and the directories under it for entry, unless the watches would cost more than there is.
func (s *Service) watchTree(root string, entry *watchEntry) {
	dirs, complete := collectDirs(s.ctx, root, s.budget)
	if !s.claimDirs(root, dirs, complete, entry) {
		return
	}
	for dir := range dirs {
		err := s.watchDir(dir, entry)
		// A folder inside that is gone or closed to natscope holds nothing the source reads.
		if err == nil || dir != root && (errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission)) {
			continue
		}
		s.mu.Lock()
		for claimed := range dirs {
			s.releaseDirLocked(claimed, entry.sourceID)
		}
		s.refuseLocked(entry, root, errs.InvalidRequest("the system does not let natscope watch %s (%v): "+
			"pick a smaller directory, or turn the watcher off and refresh the source by hand", dir, err))
		s.mu.Unlock()
		return
	}
	s.logger.Debug("watching directory",
		slog.String("source_id", entry.sourceID),
		slog.String("dir", root),
		slog.Int("dirs", len(dirs)))
}

// claimDirs counts dirs as watched for entry, or tells on entry why they are not. A watch that has ended claims nothing.
func (s *Service) claimDirs(root string, dirs map[string]int, complete bool, entry *watchEntry) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.isCurrentLocked(entry) {
		return false
	}
	if !complete || s.costWithLocked(dirs) > s.budget.limit {
		s.refuseLocked(entry, root, s.budget.exceeded())
		return false
	}
	for dir, size := range dirs {
		if s.dirMap[dir] == nil {
			s.dirMap[dir] = make(map[string]struct{})
			s.sizes[dir] = size
			s.cost += size
		}
		s.dirMap[dir][entry.sourceID] = struct{}{}
	}
	return true
}

// costWithLocked is what all watches cost once dirs are watched too.
func (s *Service) costWithLocked(dirs map[string]int) int {
	total := s.cost
	for dir, size := range dirs {
		if _, watched := s.sizes[dir]; !watched {
			total += size
		}
	}
	return total
}

func (s *Service) refuseLocked(entry *watchEntry, root string, reason error) {
	entry.err = reason
	s.logger.Warn("directory not watched",
		slog.String("source_id", entry.sourceID), slog.String("dir", root), slogx.Error(reason))
}

// watchDir watches a directory entry has claimed, along with the sources that already watch it. The lock is held for one
// directory at a time, and a claim that is gone by then is left alone.
func (s *Service) watchDir(dir string, entry *watchEntry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, claimed := s.dirMap[dir][entry.sourceID]; !claimed || !s.isCurrentLocked(entry) {
		return nil
	}
	err := s.watcher.Add(dir)
	if err != nil {
		s.releaseDirLocked(dir, entry.sourceID)
	}
	return err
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

	for dir := range s.dirMap {
		s.releaseDirLocked(dir, entry.sourceID)
	}
}

// releaseDirLocked ends the watch of dir for sourceID, and the watch itself when no other source needs it.
func (s *Service) releaseDirLocked(dir, sourceID string) {
	sources, watched := s.dirMap[dir]
	delete(sources, sourceID)
	if watched && len(sources) == 0 {
		s.dropDirLocked(dir)
	}
}

func (s *Service) dropDirLocked(dir string) {
	_ = s.watcher.Remove(dir) //nolint:errcheck // fsnotify removes the watch of a deleted directory by itself
	delete(s.dirMap, dir)
	s.cost -= s.sizes[dir]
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
	s.releaseStrays()
	if event.Op&fsnotify.Create != 0 && !s.fits(event.Name) {
		return
	}
	switch {
	case strings.HasSuffix(event.Name, ".proto"), protosource.IsBufConfig(filepath.Base(event.Name)):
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

// fits counts a file or directory that appeared at path in a watched directory. When the watches cost too much with it, it
// ends those of every source the directory belongs to, tells on them why, and reports false.
func (s *Service) fits(path string) bool {
	if s.budget.entry == 0 {
		return true
	}
	dir := filepath.Dir(path)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.dirMap[dir] == nil {
		s.strayLocked(path)
		return false
	}
	s.sizes[dir] += s.budget.entry
	s.cost += s.budget.entry
	if s.cost <= s.budget.limit {
		return true
	}
	if s.recountLocked(); s.cost <= s.budget.limit {
		return true
	}
	for sourceID := range maps.Clone(s.dirMap[dir]) {
		entry := s.entries[sourceID]
		s.removeWatchLocked(entry)
		s.refuseLocked(entry, entry.dirPath, s.budget.exceeded())
		s.scheduleLocked(entry)
	}
	s.strayLocked(path)
	return false
}

// recountLocked counts what the watched directories hold now: files that left them are still in the sizes.
func (s *Service) recountLocked() {
	s.cost = 0
	for dir := range s.sizes {
		files, _ := os.ReadDir(dir) //nolint:errcheck // a directory that is gone holds nothing
		s.sizes[dir] = s.budget.directory + len(files)*s.budget.entry
		s.cost += s.sizes[dir]
	}
}

// strayLocked remembers a file fsnotify goes on to watch by itself: it reports the files of a directory one by one, also
// after the watch of the directory has ended.
func (s *Service) strayLocked(path string) {
	s.strays = append(s.strays, path)
	if len(s.strays) == 1 {
		time.AfterFunc(strayDelay, s.releaseStrays)
	}
}

func (s *Service) releaseStrays() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, path := range s.strays {
		if s.dirMap[filepath.Dir(path)] == nil && s.dirMap[path] == nil {
			_ = s.watcher.Remove(path) //nolint:errcheck // most often fsnotify has not come to watch it
		}
	}
	s.strays = nil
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
	owners := s.entriesAboveLocked(root)
	s.mu.Unlock()

	for _, owner := range owners {
		s.watchTree(root, owner)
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

// rootOf returns the path fsnotify names the events under path with: cleaned, and followed when it is a symlink,
// which a directory walk does not do.
func rootOf(path string) string {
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

// collectDirs returns root and every directory under it, for recursive watching, with what the watch of each one costs.
// Version control data and installed packages are left out. The walk ends, with complete false, as soon as the watches
// would cost more than the budget has or ctx is done.
func collectDirs(ctx context.Context, root string, budget watchBudget) (dirs map[string]int, complete bool) {
	dirs = make(map[string]int)
	total := 0
	complete = true
	//nolint:errcheck // the walk goes on past what it cannot read
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if total > budget.limit || ctx.Err() != nil {
			complete = false
			return filepath.SkipAll
		}
		if parent := filepath.Dir(path); path != root {
			dirs[parent] += budget.entry
			total += budget.entry
		}
		if d.IsDir() {
			if d.Name() == ".git" || d.Name() == "node_modules" {
				return filepath.SkipDir
			}
			dirs[path] = budget.directory
			total += budget.directory
		}
		return nil
	})
	return dirs, complete && total <= budget.limit
}

var _ fwsvc.Service = (*Service)(nil)
