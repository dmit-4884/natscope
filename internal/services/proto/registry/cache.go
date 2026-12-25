// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package registry

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/altessa-s/go-atlas-core/runtime/panics"
	"github.com/altessa-s/go-atlas/cache/lru"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/protoschema"

	coreerrs "github.com/altessa-s/go-atlas-core/errors"
)

// DescriptorsLookup is the minimal storage contract the cache needs, defined
// locally to keep this package free of storage-layer imports.
type DescriptorsLookup interface {
	Get(ctx context.Context, sourceID, revision string) (*entities.ProtoDescriptor, error)
	GetByFingerprint(ctx context.Context, sourceID, fingerprint string) (*entities.ProtoDescriptor, error)
}

// maxCachedSnapshots bounds the cache. Snapshots hold parsed descriptor sets,
// and nothing evicts them on its own: a long session that browses many
// source/tag pairs would otherwise grow without limit.
const maxCachedSnapshots = 32

// Cache is a thread-safe per-snapshot registry cache that keeps the most
// recently used snapshots; concurrent lookups of a cold key share one parse.
type Cache struct {
	descriptors DescriptorsLookup
	entries     *lru.Cache[string, *Snapshot]

	mu sync.Mutex
	// versions counts the invalidations of a source. Its snapshots are kept under the version their parse started at,
	// so nobody finds one whose parse an invalidation overtook.
	versions map[string]uint64
}

// NewCache constructs a new Cache wrapping the given descriptor storage.
func NewCache(descriptors DescriptorsLookup) *Cache {
	return &Cache{
		descriptors: descriptors,
		entries:     panics.MustResult(lru.NewCache[string, *Snapshot](maxCachedSnapshots)),
		versions:    make(map[string]uint64),
	}
}

// GetOrBuild returns the cached snapshot for (sourceID, revision), parsing from
// storage on miss; concurrent calls share one parse.
func (c *Cache) GetOrBuild(ctx context.Context, sourceID, revision string) (*Snapshot, error) {
	if sourceID == "" {
		return nil, errs.ErrMappingSourceNotFound
	}
	if revision == "" {
		return nil, errs.ErrMappingDescriptorMissing
	}

	return c.entries.GetOrCompute(ctx, c.key(sourceID, revision), func(ctx context.Context) (*Snapshot, error) {
		d, err := c.descriptors.Get(ctx, sourceID, revision)
		if err != nil {
			if errors.Is(err, errs.ErrProtoDescriptorNotFound) {
				return nil, errs.ErrMappingDescriptorMissing
			}
			return nil, coreerrs.Wrap(err, "registry: load descriptor")
		}
		if len(d.DescriptorSet) == 0 {
			return nil, errs.ErrMappingDescriptorMissing
		}

		schema, err := protoschema.ParseSchema(d.DescriptorSet)
		if err != nil {
			return nil, coreerrs.Wrap(err, "registry: parse descriptor")
		}

		return &Snapshot{
			SourceID:    sourceID,
			Revision:    revision,
			Descriptor:  d,
			Schema:      schema,
			ParsedAt:    time.Now(),
			Fingerprint: d.Fingerprint,
		}, nil
	})
}

// GetByFingerprint returns the cached snapshot for a content hash, scoped to
// sourceID — required, since two sources can compile to identical bytes.
func (c *Cache) GetByFingerprint(ctx context.Context, sourceID, fingerprint string) (*Snapshot, error) {
	if fingerprint == "" {
		return nil, errs.ErrMappingDescriptorMissing
	}
	if sourceID == "" {
		return nil, errs.ErrMappingSourceIDRequired
	}

	current := c.key(sourceID, "")
	for key, snap := range c.entries.All() {
		if strings.HasPrefix(key, current) && snap.Fingerprint == fingerprint {
			return snap, nil
		}
	}

	d, err := c.descriptors.GetByFingerprint(ctx, sourceID, fingerprint)
	if err != nil {
		if errors.Is(err, errs.ErrProtoDescriptorNotFound) {
			return nil, errs.ErrMappingDescriptorMissing
		}
		return nil, coreerrs.Wrap(err, "registry: lookup by fingerprint")
	}
	return c.GetOrBuild(ctx, d.SourceID, d.Revision)
}

// InvalidateSource drops the cached snapshots of a source whose stored schemas changed.
func (c *Cache) InvalidateSource(sourceID string) {
	c.mu.Lock()
	c.versions[sourceID]++
	c.mu.Unlock()
	for key := range c.entries.Keys() {
		if strings.HasPrefix(key, sourceID+"\x00") {
			c.entries.Remove(key)
		}
	}
}

// key names the current snapshot of a revision; without a revision, it starts the keys of all current ones of a source.
func (c *Cache) key(sourceID, revision string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return sourceID + "\x00" + strconv.FormatUint(c.versions[sourceID], 10) + "\x00" + revision
}
