// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package live

import (
	"context"
	"errors"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"

	corecontext "github.com/altessa-s/go-atlas-core/context"
)

const (
	// kvWatchValueBytes caps the value a watch sends with a change; the key itself holds the rest.
	kvWatchValueBytes = 1024

	// kvHealthInterval is how often a watch checks that its bucket's stream is reachable: a watch over a stream whose
	// server is down just waits, so without the check it would look live while nothing can arrive. The check also finds
	// revisions that left without a change to report.
	kvHealthInterval = 5 * time.Second

	// kvHealthTimeout bounds one check.
	kvHealthTimeout = 3 * time.Second
)

// WatchKV sends the changes of a bucket in batches until ctx ends, emit fails, the connection drops the watch or the
// bucket is deleted, which ends it with errs.ErrBucketNotFound. The first frame is empty and confirms the watch is
// running; a frame without changes also reports the bucket's stream going offline and coming back, and revisions that
// left the bucket unseen.
func (s *Service) WatchKV(ctx context.Context, in *entities.KVWatchRequest, emit func(entities.KVWatchEvent) error) error {
	place, release, err := s.slots.acquire(ctx, in.Browser)
	if err != nil {
		return err
	}
	defer release()
	client, err := s.kv(ctx, in.ConnectionID)
	if err != nil {
		return err
	}
	changes, err := client.WatchKV(ctx, in.Bucket, in.Filter)
	if err != nil {
		return err
	}
	// The caller reads the keys once it gets the first frame, so what leaves from here on is news.
	before, _ := s.readBucket(ctx, in) //nolint:errcheck // the check below finds out what is wrong with the bucket
	if err := emit(entities.KVWatchEvent{Changes: []entities.KVChange{}}); err != nil {
		return err
	}

	ticker := time.NewTicker(batchInterval)
	defer ticker.Stop()
	health := time.NewTicker(kvHealthInterval)
	defer health.Stop()

	var batch []entities.KVChange
	trailing := false // see session.run
	offline := false
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		out := batch
		batch, trailing = nil, true
		return emit(entities.KVWatchEvent{Changes: out})
	}

	report := func(now bool) error {
		if now == offline {
			return nil
		}
		offline = now
		if err := flush(); err != nil {
			return err
		}
		return emit(entities.KVWatchEvent{Changes: []entities.KVChange{}, Offline: offline})
	}

	for {
		select {
		case <-ctx.Done():
			return nil
		case <-place.lost:
			return errs.ErrLiveTakenOver
		case change, ok := <-changes:
			if !ok {
				if ctx.Err() != nil {
					return nil
				}
				if err := flush(); err != nil {
					return err
				}
				return errs.ErrNATSConnectionClosed
			}
			offline = false
			if len(change.Value) > kvWatchValueBytes {
				change.Value = clipBytes(change.Value, kvWatchValueBytes)
			}
			batch = append(batch, change)
			if len(batch) >= maxBatchSize {
				if err := flush(); err != nil {
					return err
				}
			}
		case <-ticker.C:
			if trailing && len(batch) == 0 {
				trailing = false
				if err := emit(entities.KVWatchEvent{Changes: []entities.KVChange{}, Offline: offline}); err != nil {
					return err
				}
			}
			if err := flush(); err != nil {
				return err
			}
			if s.natsService.LinkDown(in.ConnectionID) {
				if err := report(true); err != nil {
					return err
				}
			}
		case <-health.C:
			bucket, bucketErr := s.readBucket(ctx, in)
			switch {
			case bucketErr == nil, errs.IsOffline(bucketErr):
				if err := report(bucketErr != nil); err != nil {
					return err
				}
				if bucketErr != nil {
					continue
				}
				if before != nil && leftUnseen(before, bucket) {
					if err := flush(); err != nil {
						return err
					}
					if err := emit(entities.KVWatchEvent{Changes: []entities.KVChange{}, Reread: true}); err != nil {
						return err
					}
				}
				before = bucket
			case errors.Is(bucketErr, errs.ErrBucketNotFound):
				if err := flush(); err != nil {
					return err
				}
				return bucketErr
			}
		}
	}
}

// readBucket reads the watched bucket. It takes the client anew each time: the pool refuses one that has lost its server at
// once, and a check that waited for the server would hold up the changes. An error other than an offline stream or a missing bucket says nothing about
// the watch.
func (s *Service) readBucket(ctx context.Context, in *entities.KVWatchRequest) (*entities.KVBucketInfo, error) {
	ctx, cancel := corecontext.WithMaxTimeout(ctx, kvHealthTimeout)
	defer cancel()
	client, err := s.kv(ctx, in.ConnectionID)
	if err != nil {
		return nil, err
	}
	return client.GetKVBucket(ctx, in.Bucket)
}

// leftUnseen reports whether revisions left a bucket between two readings in a way no watch reports. A bucket holds
// fewer once somebody clears it. One whose keys expire without a marker may lose some while others arrive, and to tell
// that from a revision that replaced an older one, the keys have to be read.
func leftUnseen(before, now *entities.KVBucketInfo) bool {
	expiresUnseen := now.TTL > 0 && now.LimitMarkerTTL == 0
	written := now.LastRevision - before.LastRevision
	return now.Values < before.Values || now.LastRevision < before.LastRevision || expiresUnseen && now.Values != before.Values+written
}
