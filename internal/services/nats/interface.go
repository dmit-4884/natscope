// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package nats

import (
	"context"
	"io"
	"iter"
	"time"

	"github.com/dmit-4884/natscope/internal/entities"
)

// ConnectionManager manages the lifecycle and health of NATS connections.
// Thread-safe; connection IDs are SavedConnection.Id, connected lazily via
// getConnection.
type ConnectionManager interface {
	// Close closes all active connections; call at shutdown.
	Close()

	// DisconnectFromPool drops a live connection from the pool (on
	// saved-connection update/delete).
	DisconnectFromPool(connectionID string)

	// GetConnectionURL returns the NATS server URL for the connection.
	GetConnectionURL(ctx context.Context, connectionID string) (string, error)

	// EnsureWritable returns errs.ErrConnectionReadOnly for a read-only connection.
	EnsureWritable(ctx context.Context, connectionID string) error

	// GetConnectionHealth returns health (RTT + state) for a connection.
	GetConnectionHealth(ctx context.Context, connectionID string) (*entities.ConnectionHealth, error)

	// TestConnection probes a connection without saving it, returning info +
	// diagnostics.
	TestConnection(ctx context.Context, in *entities.TestConnectionRequest) (*entities.TestConnectionResult, error)
}

// StreamReader provides read-only access to JetStream streams and their
// messages.
type StreamReader interface {
	// ListStreams returns all JetStream streams (parallel fetch).
	ListStreams(ctx context.Context, connectionID string) ([]entities.StreamInfo, error)

	// ListStreamNames returns the names of all JetStream streams, sorted.
	ListStreamNames(ctx context.Context, connectionID string) ([]string, error)

	// GetStreamRelations returns which streams source, mirror or republish into which.
	GetStreamRelations(ctx context.Context, connectionID string) (*entities.StreamRelations, error)

	// GetStreamInfo returns detail for one stream.
	GetStreamInfo(ctx context.Context, connectionID string, streamName string) (*entities.StreamInfo, error)

	// GetStreamConsumers returns all consumers for a stream (parallel fetch).
	GetStreamConsumers(
		ctx context.Context,
		connectionID string,
		streamName string,
	) ([]entities.ConsumerInfo, error)

	// GetMessages fetches a page with subject filtering (NATS wildcards * and >).
	GetMessages(
		ctx context.Context,
		connectionID string,
		streamName string,
		opts entities.GetMessagesOptions,
	) (*entities.MessagesResponse, error)

	// GetMessage fetches one message by sequence number.
	GetMessage(
		ctx context.Context,
		connectionID string,
		streamName string,
		sequence uint64,
	) (*entities.Message, error)

	// GetNextMessage returns the first message at or after startSeq on any of subjects (every subject when empty),
	// or nil when none matches; it reads the stream directly.
	GetNextMessage(
		ctx context.Context,
		connectionID string,
		streamName string,
		startSeq uint64,
		subjects []string,
	) (*entities.Message, error)

	// ScanMessages reads the stored messages in opts' range oldest first; stopping the iteration releases what the
	// scan holds on the server.
	ScanMessages(ctx context.Context, connectionID, streamName string, opts entities.ScanOptions) iter.Seq2[*entities.Message, error]

	// FollowStream yields the messages of a stream from opts.FromSequence on and every one stored later, in order, with a
	// gap wherever a message is missing; the first event tells where it starts. It takes nothing from the consumers of
	// the stream. It ends with ctx or with an error.
	FollowStream(
		ctx context.Context,
		connectionID string,
		streamName string,
		opts entities.FollowOptions,
	) iter.Seq2[entities.FollowEvent, error]

	// SeqAtTime returns the first sequence stored at or after t, or the last sequence plus one when none is.
	SeqAtTime(ctx context.Context, connectionID, streamName, fetchMethod string, t time.Time) (uint64, error)
}

// StreamManager creates, mutates, and deletes JetStream streams and their
// messages.
type StreamManager interface {
	// CreateStream creates a JetStream stream.
	CreateStream(
		ctx context.Context,
		connectionID string,
		config entities.StreamCreateRequest,
	) (*entities.StreamInfo, error)

	// UpdateStream updates mutable fields of a stream.
	UpdateStream(
		ctx context.Context,
		connectionID string,
		name string,
		config entities.StreamUpdateRequest,
	) (*entities.StreamInfo, error)

	// DeleteStream deletes a stream and its data (irreversible).
	DeleteStream(ctx context.Context, connectionID string, name string) error

	// PurgeStream removes messages by subject or keep-count, returning the count
	// purged.
	PurgeStream(
		ctx context.Context,
		connectionID string,
		name string,
		req entities.StreamPurgeRequest,
	) (uint64, error)

	// CountPurge counts the messages PurgeStream would remove with the same options.
	CountPurge(ctx context.Context, connectionID string, name string, req entities.StreamPurgeRequest) (uint64, error)

	// CountOverLimits counts the stored messages the server removes as soon as limits are saved.
	CountOverLimits(ctx context.Context, connectionID string, name string, limits entities.StreamLimits) (*entities.OverLimits, error)

	// SealStream makes a stream read-only (irreversible); returns updated info.
	SealStream(ctx context.Context, connectionID string, name string) (*entities.StreamInfo, error)

	// DeleteMessage deletes a message by sequence (secure overwrites data first);
	// ErrMsgNotFound if missing, precondition error if deletes denied.
	DeleteMessage(
		ctx context.Context,
		connectionID string,
		streamName string,
		sequence uint64,
		secure bool,
	) error
}

// ConsumerManager creates, mutates, and deletes JetStream consumers.
type ConsumerManager interface {
	// CreateConsumer creates a consumer on a stream.
	CreateConsumer(
		ctx context.Context,
		connectionID string,
		streamName string,
		config entities.ConsumerCreateRequest,
	) (*entities.ConsumerInfo, error)

	// UpdateConsumer updates mutable fields of a consumer.
	UpdateConsumer(
		ctx context.Context,
		connectionID, streamName, consumerName string,
		config entities.ConsumerUpdateRequest,
	) (*entities.ConsumerInfo, error)

	// DeleteConsumer deletes a consumer.
	DeleteConsumer(
		ctx context.Context,
		connectionID string,
		streamName string,
		consumerName string,
	) error

	// PauseConsumer pauses until the RFC3339 pauseUntil; non-RFC3339 yields
	// errs.NATSValidationError.
	PauseConsumer(
		ctx context.Context,
		connectionID string,
		streamName string,
		consumerName string,
		pauseUntil string,
	) (*entities.ConsumerPauseResponse, error)

	// ResumeConsumer resumes a paused consumer and returns the server's post-resume state.
	ResumeConsumer(
		ctx context.Context,
		connectionID string,
		streamName string,
		consumerName string,
	) (*entities.ConsumerPauseResponse, error)

	// ResetConsumer resets a consumer's delivery state, optionally to a stream
	// sequence (NATS 2.14+; older servers yield errs.ErrFeatureUnsupported).
	ResetConsumer(
		ctx context.Context,
		connectionID string,
		streamName string,
		consumerName string,
		sequence *uint64,
	) (*entities.ConsumerResetResponse, error)

	// UnpinConsumer releases the pinned client of a priority group (NATS 2.11+;
	// older servers yield errs.ErrFeatureUnsupported).
	UnpinConsumer(
		ctx context.Context,
		connectionID string,
		streamName string,
		consumerName string,
		group string,
	) error
}

// Publisher publishes messages over core NATS and to JetStream streams.
type Publisher interface {
	// Publish sends a core NATS message and flushes it.
	Publish(
		ctx context.Context,
		connectionID string,
		subject string,
		data []byte,
		headers map[string][]string,
	) error

	// PublishToStream publishes to a JetStream stream, returning the ack.
	PublishToStream(
		ctx context.Context,
		connectionID string,
		subject string,
		data []byte,
		headers map[string][]string,
	) (*entities.PubAck, error)
}

// Requester sends core NATS requests.
type Requester interface {
	// Request sends a core NATS request and returns the first reply before ctx
	// ends; errs.ErrNATSNoResponders when nothing listens on subject.
	Request(
		ctx context.Context,
		connectionID string,
		subject string,
		data []byte,
		headers map[string][]string,
	) (*entities.Reply, error)
}

// Subscriber creates live subscriptions over core NATS and tells how their connection is.
type Subscriber interface {
	// Subscribe creates a Core NATS subscription for live streaming.
	Subscribe(
		ctx context.Context,
		connectionID string,
		subject string,
		handler entities.MessageHandler,
		onDenied func(error),
	) (entities.Subscription, error)

	// ConnectionGone returns a channel that closes once the live connection for connectionID, made if there is none, is
	// closed or replaced, and the subscriptions over it with it.
	ConnectionGone(ctx context.Context, connectionID string) (<-chan struct{}, error)

	// LinkDown reports whether the pooled connection for connectionID has lost its server.
	LinkDown(connectionID string) bool

	// Reconnects counts how often the pooled connection for connectionID came back after it had lost its server.
	Reconnects(connectionID string) uint64
}

// ServiceDiscoverer asks NATS Micro services about themselves over $SRV.
type ServiceDiscoverer interface {
	// MicroInfo collects every instance's answer to $SRV.INFO.
	MicroInfo(ctx context.Context, connectionID string) ([]entities.MicroReport, error)

	// MicroStats collects every instance's answer to $SRV.STATS.
	MicroStats(ctx context.Context, connectionID string) ([]entities.MicroReport, error)
}

// StatsReader reports aggregated stream/consumer statistics and server info.
type StatsReader interface {
	// GetAllStreamsStats returns stats for all streams.
	GetAllStreamsStats(ctx context.Context, connectionID string) ([]entities.StreamStats, error)

	// GetStreamStats returns detailed stats for one stream (subject breakdown +
	// cluster).
	GetStreamStats(
		ctx context.Context,
		connectionID string,
		streamName string,
	) (*entities.StreamStats, error)

	// GetConsumersOverview returns every readable consumer across all streams, the streams, and the streams
	// whose consumers could not be listed.
	GetConsumersOverview(ctx context.Context, connectionID string) (*entities.ConsumersOverview, error)

	// GetServerInfo returns server detail incl. cluster and JetStream account
	// stats.
	GetServerInfo(ctx context.Context, connectionID string) (*entities.ServerInfo, error)
}

// KVStore manages JetStream KeyValue buckets and keys.
type KVStore interface {
	// ListKVBuckets returns all KeyValue buckets.
	ListKVBuckets(ctx context.Context, connectionID string) ([]entities.KVBucketInfo, error)

	// CreateKVBucket creates a KeyValue bucket.
	CreateKVBucket(
		ctx context.Context,
		connectionID string,
		config entities.KVBucketConfig,
	) (*entities.KVBucketInfo, error)

	// UpdateKVBucket changes the settings of a bucket that update names and keeps every other one.
	UpdateKVBucket(
		ctx context.Context,
		connectionID string,
		bucket string,
		update entities.KVBucketUpdateRequest,
	) (*entities.KVBucketInfo, error)

	// PurgeKVBucket removes every key and revision of a bucket, leaving no delete markers.
	PurgeKVBucket(ctx context.Context, connectionID string, bucket string) error

	// DeleteKVBucket deletes a KeyValue bucket and its data.
	DeleteKVBucket(ctx context.Context, connectionID string, bucket string) error

	// GetKVBucket returns info for one KeyValue bucket.
	GetKVBucket(ctx context.Context, connectionID string, bucket string) (*entities.KVBucketInfo, error)

	// WatchKV reports every change from now on to keys matching filter; the channel closes when the watch ends.
	WatchKV(ctx context.Context, connectionID string, bucket string, filter string) (<-chan entities.KVChange, error)

	// ListKVKeys returns the first query.Limit keys of a bucket by name that match query.
	ListKVKeys(ctx context.Context, connectionID string, bucket string, query entities.KVKeysQuery) (entities.KVKeyList, error)

	// GetKVKey returns value + metadata for a key.
	GetKVKey(
		ctx context.Context,
		connectionID string,
		bucket string,
		key string,
	) (*entities.KVEntry, error)

	// GetKVKeyHistory returns the stored revisions of a key, oldest first,
	// including delete/purge markers.
	GetKVKeyHistory(
		ctx context.Context,
		connectionID string,
		bucket string,
		key string,
	) ([]entities.KVEntry, error)

	// PutKVKey stores a value, returning its revision. A non-zero
	// expectedRevision performs a compare-and-swap update.
	PutKVKey(
		ctx context.Context,
		connectionID string,
		bucket string,
		key string,
		value []byte,
		expectedRevision uint64,
	) (uint64, error)

	// CreateKVKey creates a key that must not exist yet; a non-zero ttl expires it after that long.
	CreateKVKey(
		ctx context.Context,
		connectionID string,
		bucket string,
		key string,
		value []byte,
		ttl time.Duration,
	) (uint64, error)

	// DeleteKVKey deletes a key, unless its revision is not the expected one; zero expects any.
	DeleteKVKey(ctx context.Context, connectionID string, bucket string, key string, expectedRevision uint64) error

	// PurgeKVKey removes a key with all its revisions, unless its revision is not the expected one; zero expects any.
	PurgeKVKey(ctx context.Context, connectionID string, bucket string, key string, expectedRevision uint64) error
}

// ObjectStore manages JetStream Object Store buckets and objects.
type ObjectStore interface {
	// ListObjectBuckets returns all Object Store buckets.
	ListObjectBuckets(ctx context.Context, connectionID string) ([]entities.ObjectBucketInfo, error)

	// CreateObjectBucket creates an Object Store bucket.
	CreateObjectBucket(
		ctx context.Context,
		connectionID string,
		config entities.ObjectBucketConfig,
	) (*entities.ObjectBucketInfo, error)

	// DeleteObjectBucket deletes a bucket and its objects.
	DeleteObjectBucket(ctx context.Context, connectionID string, bucket string) error

	// GetObjectBucket returns info for one Object Store bucket.
	GetObjectBucket(ctx context.Context, connectionID string, bucket string) (*entities.ObjectBucketInfo, error)

	// ListObjects returns all objects in a bucket.
	ListObjects(ctx context.Context, connectionID string, bucket string) ([]*entities.ObjectInfo, error)

	// GetObject returns content + metadata of an object.
	GetObject(
		ctx context.Context,
		connectionID string,
		bucket string,
		name string,
	) ([]byte, *entities.ObjectInfo, error)

	// PutObject stores an object.
	PutObject(
		ctx context.Context,
		connectionID string,
		bucket string,
		meta entities.ObjectMeta,
		data []byte,
	) (*entities.ObjectInfo, error)

	// OpenObject streams an object's content for as long as ctx lives; the caller closes the reader. A read at the end of
	// content that does not match its digest is errs.ErrObjectDamaged.
	OpenObject(ctx context.Context, connectionID string, bucket string, name string) (io.ReadCloser, *entities.ObjectInfo, error)

	// CheckObject fails when a download of the version nuid of an object would: the object is gone, was replaced, or a
	// part of its content is missing.
	CheckObject(ctx context.Context, connectionID, bucket, name, nuid string) error

	// PutObjectStream stores an object read from r; size, when not negative, is its length. A failed upload leaves the
	// object of that name as it was. With meta.Create an existing one is errs.ErrObjectAlreadyExists.
	PutObjectStream(
		ctx context.Context,
		connectionID string,
		bucket string,
		meta entities.ObjectMeta,
		r io.Reader,
		size int64,
	) (*entities.ObjectInfo, error)

	// DeleteObject deletes an object.
	DeleteObject(ctx context.Context, connectionID string, bucket string, name string) error

	// SealObjectBucket makes a bucket read-only (irreversible).
	SealObjectBucket(ctx context.Context, connectionID string, bucket string) error
}
