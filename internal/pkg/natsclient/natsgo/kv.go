// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package natsgo

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/altessa-s/go-atlas-core/collections/slices"
	"github.com/altessa-s/go-atlas-core/runtime/panics"
	"github.com/altessa-s/go-convert"
	"github.com/altessa-s/go-normalize"

	"github.com/dmit-4884/natscope/internal/entities"
	"github.com/dmit-4884/natscope/internal/errs"
	"github.com/dmit-4884/natscope/internal/pkg/natsutil"

	corecontext "github.com/altessa-s/go-atlas-core/context"
)

// kvKeyPattern mirrors nats.go's key charset (jetstream/kv.go validKeyRe).
var kvKeyPattern = regexp.MustCompile(`^[-/_=.a-zA-Z0-9]+$`)

// isClientKVKey reports whether nats.go, and the other NATS clients with it, takes key for the name of a key.
func isClientKVKey(key string) bool {
	return key != "" && key[0] != '.' && key[len(key)-1] != '.' && !strings.Contains(key, "..") && kvKeyPattern.MatchString(key)
}

// validateNewKVKey rejects a name the NATS clients would refuse to read.
func validateNewKVKey(key string) error {
	if err := validateNATSSubjectLength("key", key); err != nil {
		return err
	}
	if isClientKVKey(key) {
		return nil
	}
	return &errs.NATSValidationError{
		Description: fmt.Sprintf("the key name %q is not allowed: use letters without accents, digits and - / _ = . with no dot at either end "+
			"and no two in a row", key),
		Cause: jetstream.ErrInvalidKey,
	}
}

// validateStoredKVKey rejects only what cannot name a single key of a bucket: a writer past the clients' checks may
// have stored any other.
func validateStoredKVKey(key string) error {
	if err := validateNATSSubjectLength("key", key); err != nil {
		return err
	}
	return natsutil.ValidateLiteralSubject(key)
}

// ListKVBuckets returns all KeyValue buckets in the connection.
func (c *Client) ListKVBuckets(ctx context.Context) ([]entities.KVBucketInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	var buckets []entities.KVBucketInfo //nolint:prealloc
	listed := map[string]bool{}
	lister := c.jetStream.KeyValueStores(ctx)
	for status := range lister.Status() {
		listed[status.Bucket()] = true
		if isKVBucket(status) {
			buckets = append(buckets, toKVBucketInfo(status))
		}
	}

	if err := lister.Error(); err != nil {
		return nil, wrapErr(err)
	}

	unlisted, err := c.unlistedKVStatuses(ctx, listed)
	if err != nil {
		return nil, err
	}
	for _, status := range unlisted {
		buckets = append(buckets, toKVBucketInfo(status))
	}

	return buckets, nil
}

// unlistedKVStatuses reads the buckets a subject-filtered listing misses, such as mirrors, whose streams have no subjects.
func (c *Client) unlistedKVStatuses(ctx context.Context, listed map[string]bool) ([]jetstream.KeyValueStatus, error) {
	var statuses []jetstream.KeyValueStatus
	names := c.jetStream.StreamNames(ctx)
	for name := range names.Name() {
		bucket, ok := strings.CutPrefix(name, kvStreamPrefix)
		if !ok || listed[bucket] {
			continue
		}
		kv, err := c.jetStream.KeyValue(ctx, bucket)
		if err != nil {
			continue
		}
		status, err := kv.Status(ctx)
		if err != nil {
			return nil, wrapErr(err)
		}
		if isKVBucket(status) {
			statuses = append(statuses, status)
		}
	}
	if err := names.Err(); err != nil {
		return nil, wrapErr(err)
	}
	return statuses, nil
}

// openKVBucket returns a bucket with its state, or errs.ErrNotAKVOrObjectBucket when the stream of its name is none.
func (c *Client) openKVBucket(ctx context.Context, bucket string) (jetstream.KeyValue, jetstream.KeyValueStatus, error) {
	kv, err := c.jetStream.KeyValue(ctx, bucket)
	if err != nil {
		return nil, nil, wrapErr(err)
	}
	status, err := kv.Status(ctx)
	if err != nil {
		return nil, nil, wrapErr(err)
	}
	if !isKVBucket(status) {
		return nil, nil, wrapErr(jetstream.ErrBadBucket)
	}
	return kv, status, nil
}

// isKVBucket reports whether the stream behind status keeps the keys of the bucket and nothing else, or mirrors a
// bucket. nats.go takes any stream with the name of a bucket and a limit of messages per subject for one.
func isKVBucket(status jetstream.KeyValueStatus) bool {
	provider, ok := status.(streamInfoProvider)
	if !ok || provider.StreamInfo() == nil {
		return false
	}
	cfg := provider.StreamInfo().Config
	if len(cfg.Subjects) == 0 {
		return cfg.Mirror != nil && strings.HasPrefix(cfg.Mirror.Name, kvStreamPrefix)
	}
	keys := fmt.Sprintf(subjKVKey, status.Bucket())
	return slices.All(cfg.Subjects, func(subject string) bool { return strings.HasPrefix(subject, keys) })
}

// CreateKVBucket creates a new KeyValue bucket.
func (c *Client) CreateKVBucket(ctx context.Context, config entities.KVBucketConfig) (*entities.KVBucketInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	_ = normalize.Normalize(&config) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	kvConfig := convert.Convert(config, &jetstream.KeyValueConfig{},
		convert.WithIgnoreFields("TTL", "LimitMarkerTTL", "Mirror", "Sources", "Republish"),
	)
	kvConfig.TTL = config.TTL
	kvConfig.LimitMarkerTTL = config.LimitMarkerTTL
	if config.LimitMarkerTTL > 0 {
		if err := c.requireFeatures(ctx, featMessageTTL); err != nil {
			return nil, err
		}
	}
	if config.Mirror != nil {
		kvConfig.Mirror = toStreamSource(config.Mirror)
	}
	kvConfig.Sources = slices.To(config.Sources, toStreamSource)
	if config.Republish != nil {
		kvConfig.RePublish = convert.Convert(config.Republish, &jetstream.RePublish{}, srcDestToJetStream)
	}
	kv, err := c.jetStream.CreateKeyValue(ctx, *kvConfig)
	if err != nil {
		return nil, wrapErr(err)
	}

	status, err := kv.Status(ctx)
	if err != nil {
		return nil, wrapErr(err)
	}

	result := toKVBucketInfo(status)
	return &result, nil
}

// DeleteKVBucket deletes a KeyValue bucket and all its data after confirming the stream is a KV bucket.
func (c *Client) DeleteKVBucket(ctx context.Context, bucket string) error {
	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	if _, _, err := c.openKVBucket(ctx, bucket); err != nil {
		return err
	}

	if err := c.jetStream.DeleteKeyValue(ctx, bucket); err != nil {
		return wrapErr(err)
	}

	return nil
}

// PurgeKVBucket removes every key and every revision of a bucket in one stream purge after confirming the stream is a
// KV bucket. It leaves no delete markers, so watchers of the bucket are not told.
func (c *Client) PurgeKVBucket(ctx context.Context, bucket string) error {
	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	if _, _, err := c.openKVBucket(ctx, bucket); err != nil {
		return err
	}
	stream, err := c.jetStream.Stream(ctx, kvStreamPrefix+bucket)
	if err != nil {
		return wrapErr(err)
	}
	if err := stream.Purge(ctx); err != nil {
		return wrapErr(err)
	}
	return nil
}

// GetKVBucket returns information about a specific KeyValue bucket.
func (c *Client) GetKVBucket(ctx context.Context, bucket string) (*entities.KVBucketInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	_, status, err := c.openKVBucket(ctx, bucket)
	if err != nil {
		return nil, err
	}

	result := toKVBucketInfo(status)
	return &result, nil
}

// defaultKVKeysLimit caps a key listing that names no limit.
const defaultKVKeysLimit = 1000

// ListKVKeys returns up to query.Limit keys matching query.Filter. The server applies the filter, and reading stops
// once one key past the limit has arrived. An empty bucket returns an empty list.
func (c *Client) ListKVKeys(ctx context.Context, bucket string, query entities.KVKeysQuery) (entities.KVKeyList, error) {
	filter := strings.TrimSpace(query.Filter)
	if filter != "" {
		if err := natsutil.ValidateSubjectPattern(filter); err != nil {
			return entities.KVKeyList{}, err
		}
	}
	limit := query.Limit
	if limit <= 0 {
		limit = defaultKVKeysLimit
	}

	kvCtx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	kv, err := c.jetStream.KeyValue(kvCtx, bucket)
	if err != nil {
		return entities.KVKeyList{}, wrapErr(err)
	}

	var filters []string
	if filter != "" {
		filters = []string{filter}
	}
	watcher, err := kv.WatchFiltered(kvCtx, filters, jetstream.IgnoreDeletes(), jetstream.MetaOnly())
	if err != nil {
		return entities.KVKeyList{}, wrapErr(err)
	}

	list, err := collectKVKeys(kvCtx, watcher, limit)
	if isTimeout(err) {
		return entities.KVKeyList{}, c.permWatch.explainTimeout(err, browseAsyncErrorWait)
	}
	if err != nil {
		return entities.KVKeyList{}, wrapErr(err)
	}
	return list, nil
}

// collectKVKeys reads the current keys a watcher reports, each once, until it reports the end of them or one key
// past limit arrives.
func collectKVKeys(ctx context.Context, watcher jetstream.KeyWatcher, limit int) (entities.KVKeyList, error) {
	defer releaseKVWatcher(ctx, watcher)

	list := entities.KVKeyList{Keys: []string{}}
	seen := make(map[string]struct{})
	for {
		select {
		case <-ctx.Done():
			return entities.KVKeyList{}, ctx.Err()
		case entry, ok := <-watcher.Updates():
			if !ok {
				return entities.KVKeyList{}, errs.ErrNATSConnectionClosed
			}
			if entry == nil {
				return list, nil
			}
			key := entry.Key()
			if _, dup := seen[key]; dup {
				continue
			}
			if len(list.Keys) == limit {
				list.Truncated = true
				return list, nil
			}
			seen[key] = struct{}{}
			list.Keys = append(list.Keys, key)
		}
	}
}

// WatchKV reports every change from now on to the keys of a bucket matching filter, a NATS pattern over key names
// (empty watches every key). The channel closes when ctx ends or the connection drops the watch.
func (c *Client) WatchKV(ctx context.Context, bucket, filter string) (<-chan entities.KVChange, error) {
	filter = strings.TrimSpace(filter)
	if filter != "" {
		if err := natsutil.ValidateSubjectPattern(filter); err != nil {
			return nil, err
		}
	}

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
	start := stream.CachedInfo().State.LastSeq

	var keys []string
	if filter != "" {
		keys = []string{filter}
	}
	watcher, err := kv.WatchFiltered(ctx, keys, jetstream.UpdatesOnly())
	if err != nil {
		return nil, wrapErr(err)
	}

	out := make(chan entities.KVChange)
	go relayKVChanges(ctx, start, watcher, out)
	return out, nil
}

// releaseKVWatcher stops a watcher and reads off, in the background, what it still sends: nats.go's delivery goroutine
// blocks on a full channel, and the step that closes the channel waits for that send.
func releaseKVWatcher(ctx context.Context, watcher jetstream.KeyWatcher) {
	_ = watcher.Stop() //nolint:errcheck // the watcher is done either way
	go func() {
		defer panics.Handle(ctx)
		for range watcher.Updates() {
		}
	}()
}

// relayKVChanges sends the watcher's changes made after revision start to out until ctx ends or the watcher closes.
// The start bound drops the history nats.go replays when it recreates the ordered consumer of a watch that has not
// seen a change yet.
func relayKVChanges(ctx context.Context, start uint64, watcher jetstream.KeyWatcher, out chan<- entities.KVChange) {
	defer panics.Handle(ctx)
	defer releaseKVWatcher(ctx, watcher)
	defer close(out)
	for {
		select {
		case <-ctx.Done():
			return
		case entry, ok := <-watcher.Updates():
			if !ok {
				return
			}
			if entry == nil || entry.Revision() <= start {
				continue
			}
			change := entities.KVChange{
				Key:       entry.Key(),
				Operation: watchedOperation(entry.Operation()),
				Revision:  entry.Revision(),
				Created:   entry.Created(),
				Value:     entry.Value(),
				Size:      len(entry.Value()),
			}
			select {
			case out <- change:
			case <-ctx.Done():
				return
			}
		}
	}
}

// GetKVKey returns the value and metadata for a key in a KeyValue bucket.
func (c *Client) GetKVKey(ctx context.Context, bucket string, key string) (*entities.KVEntry, error) {
	if err := validateStoredKVKey(key); err != nil {
		return nil, wrapErr(err)
	}

	kvCtx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	stream, err := c.kvStream(kvCtx, bucket)
	if err != nil {
		return nil, err
	}
	msg, err := stream.GetLastMsgForSubject(kvCtx, kvReadSubject(stream, bucket, key))
	if err != nil {
		return nil, wrapErr(keyError(err))
	}
	result := toKVEntry(bucket, key, msg)
	if result.Operation != kvOperationPut {
		return nil, wrapErr(jetstream.ErrKeyDeleted)
	}
	return &result, nil
}

// kvStream returns the stream behind a bucket.
func (c *Client) kvStream(ctx context.Context, bucket string) (jetstream.Stream, error) {
	// The bucket call names what is missing or wrong as a bucket and not as a stream.
	if _, err := c.jetStream.KeyValue(ctx, bucket); err != nil {
		return nil, wrapErr(err)
	}
	stream, err := c.jetStream.Stream(ctx, kvStreamPrefix+bucket)
	return stream, wrapErr(err)
}

// kvReadSubject is the subject of a key in the stream of a bucket; a mirror holds the subjects of the bucket it copies.
func kvReadSubject(stream jetstream.Stream, bucket, key string) string {
	if source := mirroredBucket(stream.CachedInfo().Config.Mirror); source != "" {
		bucket = source
	}
	return fmt.Sprintf(subjKVKey, bucket) + key
}

func keyError(err error) error {
	if errors.Is(err, errs.ErrMsgNotFound) {
		return jetstream.ErrKeyNotFound
	}
	return err
}

func watchedOperation(op jetstream.KeyValueOp) string {
	switch op {
	case jetstream.KeyValueDelete:
		return kvOperationDelete
	case jetstream.KeyValuePurge:
		return kvOperationPurge
	default:
		return kvOperationPut
	}
}

// parseMsgTTL reads a Nats-TTL value the way the server does: a Go duration or whole seconds; "never" and
// anything unreadable mean no expiry.
func parseMsgTTL(value string) time.Duration {
	if d, err := time.ParseDuration(value); err == nil {
		return d
	}
	if secs, err := strconv.Atoi(value); err == nil && secs > 0 {
		return time.Duration(secs) * time.Second
	}
	return 0
}

// minKeyTTL is the shortest TTL the server accepts on a message.
const minKeyTTL = time.Second

// CreateKVKey creates a key that must not exist yet. A non-zero ttl expires the key after that long; the bucket must
// allow a TTL per key.
func (c *Client) CreateKVKey(ctx context.Context, bucket string, key string, value []byte, ttl time.Duration) (uint64, error) {
	if err := validateNewKVKey(key); err != nil {
		return 0, wrapErr(err)
	}
	if ttl != 0 && ttl < minKeyTTL {
		return 0, &errs.NATSValidationError{Description: "a key TTL must be at least 1s"}
	}

	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	var opts []jetstream.KVCreateOpt
	if ttl > 0 {
		if err := c.requireFeatures(ctx, featMessageTTL); err != nil {
			return 0, err
		}
		opts = append(opts, jetstream.KeyTTL(ttl))
	}

	kv, err := c.jetStream.KeyValue(ctx, bucket)
	if err != nil {
		return 0, wrapErr(err)
	}

	revision, err := kv.Create(ctx, key, value, opts...)
	switch {
	case errors.Is(err, jetstream.ErrKeyExists):
		description := fmt.Sprintf("key %q already exists", key)
		if ttl > 0 {
			description += "; a TTL can only be set on a new key"
		}
		return 0, &errs.NATSValidationError{Description: description, Cause: err}
	case isAPIErrorCode(err, jsErrCodeMessageTTLDisabled):
		return 0, &errs.NATSValidationError{
			Description: fmt.Sprintf("bucket %q does not allow a TTL per key; turn on the key TTL marker in its settings", bucket),
			Cause:       err,
		}
	case err != nil:
		return 0, c.kvWriteError(ctx, bucket, key, value, err)
	}
	return revision, nil
}

// kvWriteError explains a value that is too large with the limit and where it is set.
func (c *Client) kvWriteError(ctx context.Context, bucket, key string, value []byte, err error) error {
	switch {
	case errors.Is(err, nats.ErrMaxPayload):
		return &errs.NATSValidationError{
			Description: fmt.Sprintf("the value takes %s and this NATS server accepts messages of up to %s (max_payload in its configuration)",
				formatSize(int64(len(value))), formatSize(c.conn.MaxPayload())),
			Cause: err,
		}
	case isAPIErrorCode(err, jsErrCodeMessageTooLarge):
		stream, infoErr := c.kvStream(ctx, bucket)
		if infoErr != nil {
			return wrapErr(err)
		}
		return &errs.NATSValidationError{
			Description: fmt.Sprintf("the value of %q takes %s and the bucket accepts up to %s with the headers (Max Value Size in its settings)",
				key, formatSize(int64(len(value))), formatSize(int64(stream.CachedInfo().Config.MaxMsgSize))),
			Cause: err,
		}
	default:
		return wrapErr(err)
	}
}

// formatSize writes a size with two decimals at most, in the largest unit that leaves a whole part.
func formatSize(bytes int64) string {
	const unit, decimals = 1024, 100
	size, name := float64(bytes), "B"
	for _, larger := range []string{"KB", "MB", "GB"} {
		if size < unit {
			break
		}
		size, name = size/unit, larger
	}
	return strconv.FormatFloat(math.Round(size*decimals)/decimals, 'f', -1, 64) + " " + name
}

// GetKVKeyHistory returns the stored revisions of a key, oldest first,
// bounded by the bucket's history depth.
func (c *Client) GetKVKeyHistory(ctx context.Context, bucket string, key string) ([]entities.KVEntry, error) {
	if err := validateStoredKVKey(key); err != nil {
		return nil, wrapErr(err)
	}

	kvCtx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	stream, err := c.kvStream(kvCtx, bucket)
	if err != nil {
		return nil, err
	}

	subject := kvReadSubject(stream, bucket, key)
	entries := make([]entities.KVEntry, 0, maxKVHistory)
	for next := uint64(1); len(entries) < maxKVHistory; {
		msg, err := stream.GetMsg(kvCtx, next, jetstream.WithGetMsgSubject(subject))
		if errors.Is(err, errs.ErrMsgNotFound) {
			break
		}
		if err != nil {
			return nil, wrapErr(err)
		}
		entries = append(entries, toKVEntry(bucket, key, msg))
		next = msg.Sequence + 1
	}
	if len(entries) == 0 {
		return nil, wrapErr(jetstream.ErrKeyNotFound)
	}
	return entries, nil
}

// Operations of a KV revision.
const (
	kvOperationPut    = "put"
	kvOperationDelete = "delete"
	kvOperationPurge  = "purge"
)

// kvOperationHeader tells the revisions that remove a key from its values; the constants are what nats.go writes.
const (
	kvOperationHeader = "KV-Operation"
	kvHeaderDelete    = "DEL"
	kvHeaderPurge     = "PURGE"
)

// kvOperation reads what a revision did: a client says so in one header, a marker of the server in another.
func kvOperation(header nats.Header) string {
	switch header.Get(kvOperationHeader) {
	case kvHeaderDelete:
		return kvOperationDelete
	case kvHeaderPurge:
		return kvOperationPurge
	}
	switch header.Get(jetstream.MarkerReasonHeader) {
	case "Remove":
		return kvOperationDelete
	case "MaxAge", "Purge":
		return kvOperationPurge
	}
	return kvOperationPut
}

// toKVEntry maps the message of a revision to the transport entity, with the value base64-encoded.
func toKVEntry(bucket, key string, msg *jetstream.RawStreamMsg) entities.KVEntry {
	return entities.KVEntry{
		Bucket:    bucket,
		Key:       key,
		Value:     base64.StdEncoding.EncodeToString(msg.Data),
		Revision:  msg.Sequence,
		Created:   msg.Time,
		Operation: kvOperation(msg.Header),
		TTL:       parseMsgTTL(msg.Header.Get(jetstream.MsgTTLHeader)),
	}
}

// PutKVKey stores a value for a key in a KeyValue bucket. When expectedRevision
// is non-zero the write is a compare-and-swap: it fails unless the key's current
// revision matches, so concurrent writers can't silently clobber each other.
func (c *Client) PutKVKey(ctx context.Context, bucket string, key string, value []byte, expectedRevision uint64) (uint64, error) {
	if err := validateNewKVKey(key); err != nil {
		return 0, wrapErr(err)
	}

	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	kv, err := c.jetStream.KeyValue(ctx, bucket)
	if err != nil {
		return 0, wrapErr(err)
	}

	var revision uint64
	if expectedRevision > 0 {
		revision, err = kv.Update(ctx, key, value, expectedRevision)
	} else {
		revision, err = kv.Put(ctx, key, value)
	}
	if err != nil {
		return 0, c.kvWriteError(ctx, bucket, key, value, err)
	}

	return revision, nil
}

// DeleteKVKey adds a delete marker to a key. When expectedRevision is non-zero the call fails with errs.ErrKeyChanged
// unless it is the key's current revision, so nobody deletes a value they have not seen.
func (c *Client) DeleteKVKey(ctx context.Context, bucket string, key string, expectedRevision uint64) error {
	return c.removeKVKey(ctx, bucket, key, expectedRevision, false)
}

// PurgeKVKey removes a key with all its revisions; expectedRevision works as in [Client.DeleteKVKey].
func (c *Client) PurgeKVKey(ctx context.Context, bucket string, key string, expectedRevision uint64) error {
	return c.removeKVKey(ctx, bucket, key, expectedRevision, true)
}

func (c *Client) removeKVKey(ctx context.Context, bucket, key string, expectedRevision uint64, purge bool) error {
	if err := validateStoredKVKey(key); err != nil {
		return wrapErr(err)
	}

	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	if !isClientKVKey(key) {
		return wrapErr(c.removeForeignKVKey(ctx, bucket, key, expectedRevision, purge))
	}
	kv, err := c.jetStream.KeyValue(ctx, bucket)
	if err != nil {
		return wrapErr(err)
	}
	remove := kv.Delete
	if purge {
		remove = kv.Purge
	}
	return wrapErr(remove(ctx, key, jetstream.LastRevision(expectedRevision)))
}

// removeForeignKVKey writes the marker nats.go would write, for a key with a name it refuses.
func (c *Client) removeForeignKVKey(ctx context.Context, bucket, key string, expectedRevision uint64, purge bool) error {
	if _, err := c.kvStream(ctx, bucket); err != nil {
		return err
	}
	subject := fmt.Sprintf(subjKVKey, bucket) + key
	if c.api != "" && c.api != defaultAPIPrefix {
		subject = c.api + "." + subject
	}
	msg := nats.NewMsg(subject)
	msg.Header.Set(kvOperationHeader, kvHeaderDelete)
	if purge {
		msg.Header.Set(kvOperationHeader, kvHeaderPurge)
		msg.Header.Set(jetstream.MsgRollup, jetstream.MsgRollupSubject)
	}
	var opts []jetstream.PublishOpt
	if expectedRevision > 0 {
		opts = append(opts, jetstream.WithExpectLastSequencePerSubject(expectedRevision))
	}
	_, err := c.jetStream.PublishMsg(ctx, msg, opts...)
	if apiErr, ok := errors.AsType[*errs.NATSAPIError](err); ok && sequenceConflict(apiErr) {
		return errs.ErrKeyChanged
	}
	return err
}

// maxKVHistory is the depth the server accepts; History is uint8 on the wire.
const maxKVHistory = 64

func toKVBucketInfo(status jetstream.KeyValueStatus) entities.KVBucketInfo {
	cfg := status.Config()

	storage := entities.StorageFile
	if cfg.Storage == jetstream.MemoryStorage {
		storage = entities.StorageMemory
	}

	replicas := max(cfg.Replicas, 1)

	history := min(max(status.History(), 0), maxKVHistory)

	var raw []byte
	if provider, ok := status.(streamInfoProvider); ok {
		raw, _ = json.Marshal(provider.StreamInfo()) //nolint:errcheck // jetstream.StreamInfo marshals deterministically
	}

	return entities.KVBucketInfo{
		Bucket:         status.Bucket(),
		Description:    cfg.Description,
		Values:         status.Values(),
		Bytes:          status.Bytes(),
		History:        uint8(history),
		TTL:            status.TTL(),
		Storage:        storage,
		Replicas:       replicas,
		IsCompressed:   status.IsCompressed(),
		Metadata:       status.Metadata(),
		MaxValueSize:   cfg.MaxValueSize,
		MaxBytes:       cfg.MaxBytes,
		LimitMarkerTTL: cfg.LimitMarkerTTL,
		MirrorOf:       mirroredBucket(cfg.Mirror),
		Raw:            string(raw),
	}
}

// mirroredBucket is the bucket a KV mirror source points at.
func mirroredBucket(mirror *jetstream.StreamSource) string {
	if mirror == nil {
		return ""
	}
	return strings.TrimPrefix(mirror.Name, kvStreamPrefix)
}

// UpdateKVBucket changes the settings of a bucket that update names and keeps every other setting of its stream.
func (c *Client) UpdateKVBucket(ctx context.Context, bucket string, update entities.KVBucketUpdateRequest) (*entities.KVBucketInfo, error) {
	ctx, cancel := corecontext.ApplyTimeout(ctx, kvOperationTimeout)
	defer cancel()

	_ = normalize.Normalize(&update) //nolint:errcheck // canonical: normalize tags can't fail on a well-formed DTO

	unlock, err := c.configLocks.Lock(ctx, kvStreamPrefix+bucket)
	if err != nil {
		return nil, wrapErr(err)
	}
	defer unlock()

	kv, _, err := c.openKVBucket(ctx, bucket)
	if err != nil {
		return nil, err
	}
	stream, err := c.jetStream.Stream(ctx, kvStreamPrefix+bucket)
	if err != nil {
		return nil, wrapErr(err)
	}

	current := stream.CachedInfo().Config
	if err = checkConfigBase(update.ExpectedInfo, current); err != nil {
		return nil, err
	}
	cfg, err := applyKVBucketUpdate(current, update)
	if err != nil {
		return nil, err
	}
	if err = c.requireFeatures(ctx, streamConfigFeatures(cfg)...); err != nil {
		return nil, err
	}
	if _, err = c.jetStream.UpdateStream(ctx, cfg); err != nil {
		return nil, wrapErr(err)
	}

	status, err := kv.Status(ctx)
	if err != nil {
		return nil, wrapErr(err)
	}
	result := toKVBucketInfo(status)
	return &result, nil
}

func applyKVBucketUpdate(cfg jetstream.StreamConfig, update entities.KVBucketUpdateRequest) (jetstream.StreamConfig, error) {
	if update.Description != nil {
		cfg.Description = *update.Description
	}
	if update.History != nil {
		cfg.MaxMsgsPerSubject = int64(max(*update.History, 1))
	}
	if update.TTL != nil {
		cfg.MaxAge = *update.TTL
		if cfg.MaxAge > 0 {
			// The server refuses a duplicate window longer than the TTL.
			cfg.Duplicates = min(cfg.Duplicates, cfg.MaxAge)
		}
	}
	if update.MaxValueSize != nil {
		cfg.MaxMsgSize = unlimitedBelowOne(*update.MaxValueSize)
	}
	if update.MaxBytes != nil {
		cfg.MaxBytes = unlimitedBelowOne(*update.MaxBytes)
	}
	if update.Replicas != nil {
		cfg.Replicas = max(*update.Replicas, 1)
	}
	if update.Compression != nil {
		cfg.Compression = jetstream.NoCompression
		if *update.Compression {
			cfg.Compression = jetstream.S2Compression
		}
	}
	if update.LimitMarkerTTL != nil {
		if cfg.SubjectDeleteMarkerTTL > 0 && *update.LimitMarkerTTL <= 0 {
			return cfg, &errs.NATSValidationError{Description: "per-key TTL cannot be turned off once a bucket allows it"}
		}
		cfg.SubjectDeleteMarkerTTL = *update.LimitMarkerTTL
		cfg.AllowMsgTTL = cfg.AllowMsgTTL || cfg.SubjectDeleteMarkerTTL > 0
	}
	if update.Metadata != nil {
		cfg.Metadata = update.Metadata
	}
	return cfg, nil
}

// unlimitedBelowOne is a size limit the way a stream stores it, where -1 means none.
func unlimitedBelowOne[T int32 | int64](limit T) T {
	if limit <= 0 {
		return -1
	}
	return limit
}
