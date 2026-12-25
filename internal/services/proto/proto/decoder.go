// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package proto

import (
	"context"
	"sync"

	"github.com/altessa-s/go-atlas-core/types/ptr"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"
	"github.com/dmit-4884/natscope/internal/services/proto/registry"

	protosvc "github.com/dmit-4884/natscope/internal/services/proto"
)

// decoder implements protosvc.Decoder. It resolves each schema once, so a page, a search or a live feed does not read
// the sources for every message.
type decoder struct {
	service  *Service
	mappings *natssubject.MappingResolver
	detect   bool

	mu    sync.Mutex
	snaps map[string]*registry.Snapshot // by source and pinned fingerprint

	active func() []*registry.Snapshot
}

// NewDecoder makes a decoder with the mappings and schemas of now.
func (s *Service) NewDecoder(ctx context.Context, detect bool) protosvc.Decoder {
	return s.newDecoder(ctx, detect)
}

func (s *Service) newDecoder(ctx context.Context, detect bool) *decoder {
	return &decoder{
		service:  s,
		mappings: s.mappingsService.Resolver(ctx),
		detect:   detect,
		snaps:    make(map[string]*registry.Snapshot),
		active: sync.OnceValue(func() []*registry.Snapshot {
			return s.activeSnapshots(context.WithoutCancel(ctx))
		}),
	}
}

// Decode decodes a payload published on subject through its mapping or a detected type; nil when neither applies.
func (d *decoder) Decode(ctx context.Context, subject string, data []byte) *entities.DecodeResult {
	if m := d.mappings.Resolve(subject); m != nil {
		snap, err := d.snapshot(ctx, m)
		if err != nil {
			return &entities.DecodeResult{
				Status: entities.DecodeFailed, MessageType: m.MessageType, SourceID: m.SourceID, Error: err.Error(), MappingPattern: m.Pattern,
			}
		}
		r := decodeWith(snap, data, m.MessageType, m.Framing)
		r.MappingPattern = m.Pattern
		return r
	}
	if d.detect && entities.DetectContentType(data) == entities.ContentTypeBinary {
		return d.decodeDetected(ctx, subject, data)
	}
	return nil
}

func (d *decoder) snapshot(ctx context.Context, m *entities.SubjectMapping) (*registry.Snapshot, error) {
	key := m.SourceID + "\x00" + ptr.Unwrap(m.PinnedFingerprint)
	d.mu.Lock()
	snap := d.snaps[key]
	d.mu.Unlock()
	if snap != nil {
		return snap, nil
	}
	snap, err := d.service.resolveDescriptorForMapping(ctx, m)
	if err != nil {
		return nil, err
	}
	d.mu.Lock()
	d.snaps[key] = snap
	d.mu.Unlock()
	return snap, nil
}
