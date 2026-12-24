// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"strconv"
	"sync"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
)

// activity counts the changes of the sources and the builds that run.
type activity struct {
	mu       sync.Mutex
	builds   map[string]int
	versions struct{ sources, schemas int64 }
}

// newActivity starts the versions at the clock, so they differ from those of the natscope that ran before.
func newActivity() *activity {
	a := &activity{builds: map[string]int{}}
	now := time.Now().UnixNano()
	a.versions.sources, a.versions.schemas = now, now
	return a
}

func (a *activity) sourcesChanged() {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.versions.sources++
}

func (a *activity) schemasChanged() {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.versions.sources++
	a.versions.schemas++
}

// build marks a source as being built until the returned function is called.
func (a *activity) build(sourceID string) (done func()) {
	step := func(n int) {
		a.mu.Lock()
		defer a.mu.Unlock()
		if a.builds[sourceID] += n; a.builds[sourceID] == 0 {
			delete(a.builds, sourceID)
		}
		a.versions.sources++
	}
	step(1)
	return func() { step(-1) }
}

func (a *activity) isBuilding(sourceID string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.builds[sourceID] > 0
}

// Versions changes with the sources and their schemas.
func (s *Service) Versions() entities.ProtoVersions {
	s.activity.mu.Lock()
	defer s.activity.mu.Unlock()
	return entities.ProtoVersions{
		Sources: strconv.FormatInt(s.activity.versions.sources, 10),
		Schemas: strconv.FormatInt(s.activity.versions.schemas, 10),
	}
}

// Activity tells what goes on with a source right now.
func (s *Service) Activity(source *entities.ProtoSource) entities.ProtoSourceActivity {
	out := entities.ProtoSourceActivity{Building: s.activity.isBuilding(source.Id)}
	if watchable(source) {
		if err := s.fileWatcher.Err(source.Id); err != nil {
			out.WatchProblem = err.Error()
		}
	}
	return out
}
