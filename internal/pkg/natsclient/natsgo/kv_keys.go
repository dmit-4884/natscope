// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/nats-io/nats.go/jetstream"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natssubject"

	corecontext "github.com/altessa-s/go-atlas-core/context"
)

const (
	// defaultKVKeysLimit caps a key listing that names no limit.
	defaultKVKeysLimit = 1000

	// maxReadKVKeys and kvKeysReadTimeout bound the reading of the names of one bucket. What was read by then is listed.
	maxReadKVKeys     = 1_000_000
	kvKeysReadTimeout = 10 * time.Second

	// kvKeysKeptFor is how long the names of the bucket listed last stay in memory.
	kvKeysKeptFor = time.Minute
)

// ListKVKeys returns the first query.Limit keys by name that match query. NATS applies the pattern. It keeps the names in
// no order and searches in none of them, so the rest happens here, over all the names; those of the bucket listed last
// stay in memory while its stream is unchanged, and typing a search or loading more reads them once.
func (c *Client) ListKVKeys(ctx context.Context, bucket string, query entities.KVKeysQuery) (entities.KVKeyList, error) {
	filter := strings.TrimSpace(query.Filter)
	if filter != "" {
		if err := natssubject.ValidateSubjectPattern(filter); err != nil {
			return entities.KVKeyList{}, err
		}
	}

	names, err := c.kvNames(ctx, bucket, filter)
	if err != nil {
		return entities.KVKeyList{}, err
	}
	return names.list(query), nil
}

// kvNames returns the names in a bucket that match filter.
func (c *Client) kvNames(ctx context.Context, bucket, filter string) (*kvNames, error) {
	lookupCtx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()
	kv, err := c.jetStream.KeyValue(lookupCtx, bucket)
	if err != nil {
		return nil, wrapErr(err)
	}
	stream, err := c.jetStream.Stream(lookupCtx, kvStreamPrefix+bucket)
	if err != nil {
		return nil, wrapErr(err)
	}
	// Read before the names: a change in between makes the next listing read them again.
	of := newKVNamesOf(bucket, filter, stream.CachedInfo())
	if names := c.listedNames.get(of); names != nil {
		return names, nil
	}

	names, err := c.readKVNames(ctx, kv, filter)
	if err != nil {
		return nil, err
	}
	names.of = of
	if names.isComplete {
		c.listedNames.keep(names)
	}
	return names, nil
}

func (c *Client) readKVNames(ctx context.Context, kv jetstream.KeyValue, filter string) (*kvNames, error) {
	var filters []string
	if filter != "" {
		filters = []string{filter}
	}
	// The names come without a request of their own, so nothing else notices that the link is lost.
	watched, end := c.permWatch.Begin(ctx, nil)
	ctx, cancel := context.WithCancel(watched)
	defer cancel()
	starting := time.AfterFunc(kvOperationTimeout, cancel)
	watcher, err := kv.WatchFiltered(ctx, filters, jetstream.MetaOnly())
	if !starting.Stop() {
		err = errs.ErrNATSTimeout
	}
	var names *kvNames
	if err == nil {
		names, err = collectKVNames(ctx, watcher, maxReadKVKeys, kvOperationTimeout, kvKeysReadTimeout)
	}
	if cause := end(); cause != nil {
		return nil, cause
	}
	if isTimeout(err) {
		return nil, c.permWatch.explainTimeout(err, browseAsyncErrorWait)
	}
	return names, wrapErr(err)
}

// collectKVNames reads the current keys a watcher reports until it reports the end of them, or limit or timeout is
// reached. It fails when none arrives within firstWait.
func collectKVNames(ctx context.Context, watcher jetstream.KeyWatcher, limit int, firstWait, timeout time.Duration) (*kvNames, error) {
	defer releaseKVWatcher(ctx, watcher)

	names := &kvNames{}
	deadline := time.NewTimer(firstWait)
	defer deadline.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-deadline.C:
			if len(names.keys) == 0 {
				return nil, errs.ErrNATSTimeout
			}
			names.sort()
			return names, nil
		case entry, ok := <-watcher.Updates():
			switch {
			case !ok:
				return nil, errs.ErrNATSConnectionClosed
			case entry == nil:
				names.isComplete = true
				names.sort()
				return names, nil
			case len(names.keys) == limit:
				names.sort()
				return names, nil
			case len(names.keys) == 0:
				deadline.Reset(timeout)
			}
			names.keys = append(names.keys, kvName{
				KVKey:    entities.KVKey{Name: entry.Key(), Operation: watchedOperation(entry.Operation())},
				revision: entry.Revision(),
			})
		}
	}
}

// kvName is a key with the revision its operation comes from.
type kvName struct {
	entities.KVKey
	revision uint64
}

// kvNames are the names in a bucket, sorted.
type kvNames struct {
	of         kvNamesOf
	keys       []kvName
	isComplete bool
}

// kvNamesOf tells which names a kvNames holds: those that match filter in a bucket whose stream looked like this. Any
// write moves lastSeq; a revision that expires or is purged without a marker changes the first sequence or the count.
type kvNamesOf struct {
	bucket, filter          string
	created                 time.Time
	firstSeq, lastSeq, msgs uint64
}

func newKVNamesOf(bucket, filter string, info *jetstream.StreamInfo) kvNamesOf {
	return kvNamesOf{
		bucket: bucket, filter: filter, created: info.Created,
		firstSeq: info.State.FirstSeq, lastSeq: info.State.LastSeq, msgs: info.State.Msgs,
	}
}

// sort orders the keys by name. A key written during the reading was reported twice; its last revision stays.
func (n *kvNames) sort() {
	slices.SortFunc(n.keys, func(a, b kvName) int {
		return cmp.Or(strings.Compare(a.Name, b.Name), cmp.Compare(b.revision, a.revision))
	})
	n.keys = slices.CompactFunc(n.keys, func(a, b kvName) bool { return a.Name == b.Name })
}

func (n *kvNames) list(query entities.KVKeysQuery) entities.KVKeyList {
	limit := query.Limit
	if limit <= 0 {
		limit = defaultKVKeysLimit
	}
	contains := strings.ToLower(query.Contains)
	list := entities.KVKeyList{Keys: []entities.KVKey{}, Incomplete: !n.isComplete}
	for _, key := range n.keys {
		if key.Operation != kvOperationPut && !query.IncludeDeleted || !strings.Contains(strings.ToLower(key.Name), contains) {
			continue
		}
		list.Total++
		if len(list.Keys) < limit {
			list.Keys = append(list.Keys, key.KVKey)
		}
	}
	return list
}

// keptKVNames holds the names listed last until kvKeysKeptFor passed without a use.
type keptKVNames struct {
	mu     sync.Mutex
	names  *kvNames
	expiry *time.Timer
}

func (k *keptKVNames) get(of kvNamesOf) *kvNames {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.names == nil || k.names.of != of {
		return nil
	}
	k.expiry.Reset(kvKeysKeptFor)
	return k.names
}

func (k *keptKVNames) keep(names *kvNames) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.expiry != nil {
		k.expiry.Stop()
	}
	k.names = names
	k.expiry = time.AfterFunc(kvKeysKeptFor, func() { k.drop(names) })
}

func (k *keptKVNames) drop(names *kvNames) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.names == names {
		k.names = nil
	}
}
