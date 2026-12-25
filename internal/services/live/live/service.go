// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"sync"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natsclient"

	livesvc "github.com/dmit-4884/natscope/internal/services/live"
	natssvc "github.com/dmit-4884/natscope/internal/services/nats"
	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
	settingssvc "github.com/dmit-4884/natscope/internal/services/settings"
)

const (
	// batchInterval is how often the messages of a session go out, maxBatchSize how many go out at once at most.
	batchInterval = 100 * time.Millisecond
	maxBatchSize  = 100

	// statsInterval is how often the statistics go out.
	statsInterval = time.Second

	// catchUpLimit is when the speed is measured at the latest, even if messages never stopped coming.
	catchUpLimit = 3 * time.Second

	// sourceBuffer is how many messages wait between the source and the session.
	sourceBuffer = 128

	// maxBacklog is how many messages of a stream a session catches up on. A list shows a tenth of that at most.
	maxBacklog = 10_000
)

// Compile-time check that Service satisfies livesvc.Service.
var _ livesvc.Service = (*Service)(nil)

// natsDeps bundles the narrow NATS roles the live service needs besides
// reading streams. The roles are injected separately so fx can
// resolve each, then embedded here for internal use.
type natsDeps struct {
	natssvc.Subscriber
}

// Service implements livesvc.Service.
type Service struct {
	streams         natssvc.ClientAs[natsclient.StreamReader]
	kv              natssvc.ClientAs[natsclient.KVReader]
	natsService     natsDeps
	protoService    protosvc.Codec
	settingsService settingssvc.Service

	sessionsMu sync.RWMutex
	sessions   map[*session]struct{}
	slots      *slots
}

// New creates a live Service.
func New(
	streams natssvc.ClientAs[natsclient.StreamReader],
	subscriber natssvc.Subscriber,
	kv natssvc.ClientAs[natsclient.KVReader],
	protoService protosvc.Codec,
	settingsService settingssvc.Service,
) *Service {
	return &Service{
		streams:         streams,
		kv:              kv,
		natsService:     natsDeps{subscriber},
		protoService:    protoService,
		settingsService: settingsService,
		sessions:        make(map[*session]struct{}),
		slots:           newSlots(),
	}
}

// BroadcastReload makes every session decode what comes next anew.
func (s *Service) BroadcastReload(cause entities.LiveReloadCause) {
	s.sessionsMu.RLock()
	defer s.sessionsMu.RUnlock()
	for sess := range s.sessions {
		sess.markReloaded(cause)
	}
}

func (s *Service) registerSession(sess *session) {
	s.sessionsMu.Lock()
	s.sessions[sess] = struct{}{}
	s.sessionsMu.Unlock()
}

func (s *Service) unregisterSession(sess *session) {
	s.sessionsMu.Lock()
	delete(s.sessions, sess)
	s.sessionsMu.Unlock()
}
