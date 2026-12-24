// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

// StreamCreateRequest is the create input for a new JetStream stream.
type StreamCreateRequest struct {
	// Name is the unique stream name (required, immutable after creation).
	Name string `normalize:"trim"`

	// Description is an optional stream description.
	Description string `normalize:"trim"`

	// Subjects is the list of subject patterns this stream will capture
	// (required).
	Subjects []string

	// Retention is the message retention policy.
	Retention RetentionPolicy

	// Storage is the storage type.
	Storage StorageType

	// Discard is the discard policy when limits are reached.
	Discard DiscardPolicy

	// MaxMsgs is the maximum number of messages in the stream (-1 for unlimited).
	MaxMsgs int64

	// MaxBytes is the maximum total size in bytes (-1 for unlimited).
	MaxBytes int64

	// MaxAge is the maximum message age (0 for unlimited).
	MaxAge time.Duration

	// MaxMsgsPerSubject is the maximum messages per subject (-1 for unlimited).
	MaxMsgsPerSubject int64

	// MaxMsgSize is the maximum individual message size in bytes (-1 for
	// unlimited).
	MaxMsgSize int32

	// MaxConsumers is the maximum number of consumers (-1 for unlimited).
	MaxConsumers int

	// Replicas is the number of stream replicas (1, 3, or 5).
	Replicas int

	// Duplicates is the duplicate detection window.
	Duplicates time.Duration

	// DenyDelete prevents message deletion when true.
	DenyDelete bool

	// DenyPurge prevents stream purging when true.
	DenyPurge bool

	// AllowRollup allows rollup headers.
	AllowRollup bool

	// AllowDirect enables direct get operations.
	AllowDirect bool

	// MirrorDirect enables direct get on mirrors.
	MirrorDirect bool

	// DiscardNewPerSubject applies discard policy per subject.
	DiscardNewPerSubject bool

	// Compression is the compression algorithm.
	Compression StoreCompression

	// FirstSeq is the initial sequence number for the stream.
	FirstSeq uint64

	// Placement specifies cluster placement preferences.
	Placement *Placement

	// Mirror configures this stream as a mirror of another stream.
	Mirror *StreamSource

	// Sources configures this stream to aggregate from other streams.
	Sources []*StreamSource

	// SubjectTransform configures subject transformation on storage.
	SubjectTransform *SubjectTransformConfig

	// Metadata is custom key-value metadata.
	Metadata map[string]string

	// NoAck disables message acknowledgments.
	NoAck bool

	// AllowMsgTTL allows per-message TTL via Nats-TTL header (NATS 2.11+).
	AllowMsgTTL bool

	// AllowAtomicPublish allows atomic batch publish operations.
	AllowAtomicPublish bool

	// AllowMsgCounter makes the stream a counter stream (NATS 2.12+, immutable).
	AllowMsgCounter bool

	// AllowMsgSchedules enables message scheduling (NATS 2.12+).
	AllowMsgSchedules bool

	// SubjectDeleteMarkerTTL is how long delete markers left by MaxAge live (NATS 2.11+).
	SubjectDeleteMarkerTTL time.Duration

	// PersistMode is how writes are flushed to storage (NATS 2.12+, immutable).
	PersistMode PersistMode

	// AllowBatchPublish enables fast-ingest batch publishing (NATS 2.14+).
	AllowBatchPublish bool

	// Republish configures re-publishing of incoming messages to another subject.
	Republish *StreamRePublish

	// ConsumerLimits are the default limits inherited by all consumers on this
	// stream.
	ConsumerLimits *StreamConsumerLimits
}

// StreamUpdateRequest holds mutable stream fields; pointers distinguish "not
// sent" (nil) from "set to zero value".
type StreamUpdateRequest struct {
	// Subjects replace the stored ones; nil leaves them, an empty list removes them all.
	Subjects *[]string

	// Description is the stream description; a non-nil empty value clears it.
	Description *string `normalize:"trim"`

	// MaxMsgs is the maximum number of messages (mutable).
	MaxMsgs *int64

	// MaxBytes is the maximum total size in bytes (mutable).
	MaxBytes *int64

	// MaxAge is the maximum message age (mutable).
	MaxAge *time.Duration

	// MaxMsgsPerSubject is the maximum messages per subject (mutable).
	MaxMsgsPerSubject *int64

	// MaxMsgSize is the maximum individual message size (mutable).
	MaxMsgSize *int32

	// MaxConsumers is the maximum number of consumers (mutable).
	MaxConsumers *int

	// Duplicates is the duplicate detection window (mutable).
	Duplicates *time.Duration

	// AllowDirect enables direct get operations (mutable).
	AllowDirect *bool

	// MirrorDirect enables direct get on mirrors (mutable).
	MirrorDirect *bool

	// Discard policy (mutable).
	Discard *DiscardPolicy

	// DiscardNewPerSubject applies discard policy per subject (mutable).
	DiscardNewPerSubject *bool

	// Sources replace the stored ones; nil leaves them, an empty list removes them all (mutable).
	Sources *[]*StreamSource

	// Metadata is custom key-value metadata (mutable).
	Metadata map[string]string

	// Compression is the storage compression algorithm (mutable since NATS 2.10).
	Compression *StoreCompression

	// Republish configures re-publishing (mutable). Empty struct = disable.
	Republish *StreamRePublish

	// SubjectTransform mutates subject transform (mutable).
	SubjectTransform *SubjectTransformConfig

	// ConsumerLimits updates default consumer limits (mutable).
	ConsumerLimits *StreamConsumerLimits

	// AllowMsgTTL updates per-message TTL allowance (mutable since NATS 2.11).
	AllowMsgTTL *bool

	// AllowAtomicPublish updates atomic publish allowance (mutable).
	AllowAtomicPublish *bool

	// AllowMsgSchedules enables message scheduling (can be enabled, never disabled).
	AllowMsgSchedules *bool

	// SubjectDeleteMarkerTTL updates the delete marker TTL (mutable; 0 disables markers).
	SubjectDeleteMarkerTTL *time.Duration

	// AllowBatchPublish updates fast batch publish allowance (mutable).
	AllowBatchPublish *bool

	// Retention is the message retention policy (mutable between limits and interest).
	Retention *RetentionPolicy

	// Replicas is the number of stream replicas (mutable in a cluster).
	Replicas *int

	// DenyDelete prevents message deletion (can be enabled, never disabled).
	DenyDelete *bool

	// DenyPurge prevents stream purging (can be enabled, never disabled).
	DenyPurge *bool

	// AllowRollup allows rollup headers (mutable).
	AllowRollup *bool

	// NoAck publishes without acknowledgements (mutable).
	NoAck *bool

	// Placement moves the stream within the cluster; an empty struct clears it.
	Placement *Placement

	// ExpectedInfo is the raw info of the stream the edit started from; empty skips the check for changes since.
	ExpectedInfo string
}

// StreamPurgeRequest is the input for purging messages from a stream.
type StreamPurgeRequest struct {
	// Filter is an optional subject filter to purge only matching messages.
	Filter string

	// Sequence purges the messages before this sequence; it cannot go along with Keep.
	Sequence uint64

	// Keep preserves this many messages (from the end).
	Keep uint64
}

// StreamLimits are the settings of a stream that remove stored messages; nil keeps the current one.
type StreamLimits struct {
	MaxMsgs           *int64
	MaxBytes          *int64
	MaxAge            *time.Duration
	MaxMsgsPerSubject *int64
	Discard           *DiscardPolicy
	Retention         *RetentionPolicy
}

// OverLimits is how many stored messages new limits remove.
type OverLimits struct {
	// Messages is the number of messages removed as soon as the limits are saved.
	Messages uint64

	// Approximate marks an estimate, as for a limit on the size.
	Approximate bool
}

// Placement specifies cluster placement preferences.
type Placement struct {
	// Cluster is the preferred cluster name.
	Cluster string

	// Tags are placement tags for server selection.
	Tags []string
}

// StreamSource is a stream source for mirroring or multi-source feeds.
type StreamSource struct {
	// Name is the source stream name.
	Name string

	// OptStartSeq is the starting sequence number.
	OptStartSeq uint64

	// OptStartTime is the starting time.
	OptStartTime *time.Time

	// FilterSubject filters messages by subject.
	FilterSubject string

	// SubjectTransforms applies subject transformations.
	SubjectTransforms []*SubjectTransformConfig

	// External configures cross-account/domain access.
	External *ExternalStream
}

// ExternalStream is the cross-account stream config for account/domain bridges.
type ExternalStream struct {
	// APIPrefix is the API prefix for the remote account.
	APIPrefix string

	// DeliverPrefix is the delivery prefix for the remote account.
	DeliverPrefix string
}

// SubjectTransformConfig is a subject transform rule applied to incoming messages.
type SubjectTransformConfig struct {
	// Source is the source subject pattern.
	Source string

	// Destination is the destination subject pattern.
	Destination string
}

// ConsumerCreateRequest is the create DTO for a JetStream consumer.
type ConsumerCreateRequest struct {
	// Name is the consumer name; the server chooses one for an ephemeral consumer without it.
	Name string `normalize:"trim"`

	// Description is an optional consumer description.
	Description string `normalize:"trim"`

	// DeliverPolicy determines where to start delivering messages.
	DeliverPolicy DeliverPolicy

	// OptStartSeq is the starting sequence for by_start_sequence policy.
	OptStartSeq uint64

	// OptStartTime is the starting time for by_start_time policy (RFC3339).
	OptStartTime string

	// AckPolicy is the acknowledgment policy.
	AckPolicy AckPolicy

	// AckWait is the acknowledgment wait time.
	AckWait time.Duration

	// MaxDeliver is the maximum delivery attempts (-1 for unlimited).
	MaxDeliver int

	// BackOff is the backoff intervals for retries.
	BackOff []time.Duration

	// FilterSubject filters messages by subject pattern.
	FilterSubject string

	// FilterSubjects filters messages by multiple subject patterns (NATS 2.10+).
	FilterSubjects []string

	// ReplayPolicy is the replay policy.
	ReplayPolicy ReplayPolicy

	// RateLimit is the rate limit in bits per second.
	RateLimit uint64

	// SampleFrequency is the sampling frequency for observability (0-100%).
	SampleFrequency string

	// MaxAckPending is the maximum pending acknowledgments.
	MaxAckPending int

	// MaxWaiting is the maximum pending pull requests.
	MaxWaiting int

	// HeadersOnly delivers only headers without message bodies.
	HeadersOnly bool

	// MaxRequestBatch is the maximum batch size for pull requests.
	MaxRequestBatch int

	// MaxRequestMaxBytes is the maximum bytes for pull requests.
	MaxRequestMaxBytes int64

	// MaxRequestExpires is the maximum pull request expiration.
	MaxRequestExpires time.Duration

	// InactiveThreshold is the time before an inactive ephemeral consumer is
	// removed.
	InactiveThreshold time.Duration

	// Replicas is the number of consumer replicas.
	Replicas int

	// MemoryStorage uses memory storage instead of file.
	MemoryStorage bool

	// Metadata is custom key-value metadata.
	Metadata map[string]string

	// Ephemeral creates a non-durable consumer removed after inactivity.
	Ephemeral bool

	// --- Push Consumer Specific ---

	// DeliverSubject is the subject for push delivery.
	DeliverSubject string

	// DeliverGroup is the queue group for load balancing.
	DeliverGroup string

	// FlowControl enables flow control for push consumers.
	FlowControl bool

	// IdleHeartbeat is the idle heartbeat interval.
	IdleHeartbeat time.Duration

	// --- Pull Consumer Priority Groups (NATS 2.11+) ---

	// PriorityPolicy is how priority groups pick pull clients.
	PriorityPolicy PriorityPolicy

	// PriorityGroups are the priority group names pull requests may target.
	PriorityGroups []string

	// PinnedTTL is how long a pinned client may stay idle before it is unpinned.
	PinnedTTL time.Duration
}

// ConsumerUpdateRequest holds mutable consumer fields; pointers distinguish
// "not sent" (nil) from "set to zero value".
type ConsumerUpdateRequest struct {
	// Description is the consumer description (mutable); "" clears it.
	Description *string `normalize:"trim"`

	// AckWait is the acknowledgment wait time (mutable).
	AckWait *time.Duration

	// MaxDeliver is the maximum delivery attempts (mutable).
	MaxDeliver *int

	// MaxAckPending is the maximum pending acknowledgments (mutable).
	MaxAckPending *int

	// Replicas is the number of consumer replicas (mutable); 0 inherits from the stream.
	Replicas *int

	// HeadersOnly delivers only headers without message bodies (mutable).
	HeadersOnly *bool

	// DeliverSubject is where a push consumer delivers (mutable for push consumers only).
	DeliverSubject *string `normalize:"trim"`

	// DeliverGroup is the queue group of a push consumer (mutable); "" removes it.
	DeliverGroup *string `normalize:"trim"`

	// RateLimit is the rate limit in bits per second (mutable).
	RateLimit *uint64

	// SampleFrequency is the sampling frequency (mutable).
	SampleFrequency *string

	// InactiveThreshold is the inactive threshold (mutable).
	InactiveThreshold *time.Duration

	// BackOff intervals (mutable).
	BackOff []time.Duration

	// MaxRequestBatch is the maximum batch size (mutable).
	MaxRequestBatch *int

	// MaxRequestMaxBytes is the maximum bytes (mutable).
	MaxRequestMaxBytes *int64

	// MaxRequestExpires is the maximum expiration (mutable).
	MaxRequestExpires *time.Duration

	// Metadata is custom key-value metadata (mutable).
	Metadata map[string]string

	// FilterSubject is the subject filter (mutable, NATS 2.10+).
	FilterSubject *string

	// FilterSubjects are the subject filters (mutable, NATS 2.10+).
	FilterSubjects []string

	// PriorityPolicy is the priority policy (mutable); PriorityNone clears groups and pinned TTL.
	PriorityPolicy *PriorityPolicy

	// PriorityGroups replace the priority groups when non-empty (mutable).
	PriorityGroups []string

	// PinnedTTL is the pinned client idle timeout (mutable).
	PinnedTTL *time.Duration

	// ExpectedInfo is the raw info of the consumer the edit started from; empty skips the check for changes since.
	ExpectedInfo string
}

// ConsumerPauseResponse is the outcome of a consumer pause request.
type ConsumerPauseResponse struct {
	// Paused indicates if the consumer is currently paused.
	Paused bool

	// PauseUntil is when the pause will end.
	PauseUntil *time.Time

	// PauseRemaining is the remaining pause duration.
	PauseRemaining time.Duration
}

// ConsumerResetResponse is the outcome of a consumer reset (NATS 2.14+).
type ConsumerResetResponse struct {
	// Consumer is the consumer state right after the reset.
	Consumer *ConsumerInfo

	// ResetSeq is the stream sequence delivery restarts at (ack floor + 1 when no sequence was given).
	ResetSeq uint64
}

// KVBucketConfig is the create/update config for a KeyValue bucket.
type KVBucketConfig struct {
	// Bucket is the bucket name (required).
	Bucket string `normalize:"trim"`

	// Description is an optional bucket description.
	Description string `normalize:"trim"`

	// MaxValueSize is the maximum value size in bytes.
	MaxValueSize int32

	// MaxBytes is the maximum total bucket size in bytes.
	MaxBytes int64

	// History is the number of historical values to keep per key (1-64).
	History uint8

	// TTL is the time-to-live for keys.
	TTL time.Duration

	// Storage is the storage type.
	Storage StorageType

	// Replicas is the number of replicas.
	Replicas int

	// Placement specifies cluster placement preferences.
	Placement *Placement

	// Metadata is custom key-value metadata.
	Metadata map[string]string

	// Mirror configures this bucket as a mirror of another bucket (NATS 2.11+).
	Mirror *StreamSource

	// Sources configures this bucket to aggregate from other buckets (NATS 2.11+).
	Sources []*StreamSource

	// Republish configures re-publishing of bucket operations to another subject.
	Republish *StreamRePublish

	// Compression turns on S2 compression of the bucket's stream.
	Compression bool

	// LimitMarkerTTL keeps a marker this long after a key expires; non-zero allows a TTL per key (NATS 2.11+).
	LimitMarkerTTL time.Duration
}

// KVBucketUpdateRequest holds the mutable settings of a bucket; nil means "not sent".
type KVBucketUpdateRequest struct {
	// Description is the bucket description; a non-nil empty value clears it.
	Description *string `normalize:"trim"`

	// MaxValueSize is the maximum value size in bytes; zero or less is unlimited.
	MaxValueSize *int32

	// MaxBytes is the maximum total bucket size in bytes; zero or less is unlimited.
	MaxBytes *int64

	// History is the number of historical values to keep per key (1-64).
	History *uint32

	// TTL is the time-to-live for keys; zero keeps them forever.
	TTL *time.Duration

	// Replicas is the number of replicas.
	Replicas *int

	// Compression turns on S2 compression of the bucket's stream.
	Compression *bool

	// LimitMarkerTTL keeps a marker this long after a key expires; non-zero allows a TTL per key. Once allowed,
	// a TTL per key stays allowed.
	LimitMarkerTTL *time.Duration

	// Metadata replaces the custom key-value metadata; an empty map clears it.
	Metadata map[string]string

	// ExpectedInfo is the raw info of the bucket the edit started from; empty skips the check for changes since.
	ExpectedInfo string
}

// KVBucketInfo is the current state of a KeyValue bucket.
type KVBucketInfo struct {
	// Bucket is the bucket name.
	Bucket string

	// Description is the bucket description.
	Description string

	// Values is the number of keys in the bucket.
	Values uint64

	// Bytes is the total size in bytes.
	Bytes uint64

	// History is the number of historical values kept per key.
	History uint8

	// TTL is the time-to-live for keys.
	TTL time.Duration

	// Storage is the storage type.
	Storage StorageType

	// Replicas is the number of replicas.
	Replicas int

	// IsCompressed indicates if the bucket uses compression.
	IsCompressed bool

	// Metadata is custom key-value metadata.
	Metadata map[string]string

	// MaxValueSize is the maximum value size in bytes; -1 is unlimited.
	MaxValueSize int32

	// MaxBytes is the maximum total bucket size in bytes; -1 is unlimited.
	MaxBytes int64

	// LimitMarkerTTL is how long a marker stays after a key expires; non-zero means keys may carry their own TTL.
	LimitMarkerTTL time.Duration

	// MirrorOf is the bucket this one mirrors; empty when it is not a mirror.
	MirrorOf string

	// LastRevision is the revision written last, 0 for none.
	LastRevision uint64

	// Raw is the raw JSON representation of the info of the stream behind the bucket.
	Raw string
}

// KVEntry is a single key-value pair from a KV bucket.
type KVEntry struct {
	// Bucket is the bucket name.
	Bucket string

	// Key is the key name.
	Key string

	// Value is the value (base64 encoded for binary data).
	Value string

	// Revision is the entry revision number.
	Revision uint64

	// Created is when the entry was created.
	Created time.Time

	// Operation is the operation type: put, delete, or purge.
	Operation string

	// TTL is how long the revision lives after Created; zero when it does not expire on its own.
	TTL time.Duration
}

// Subject is the stream subject holding the entry; subject mappings match it.
func (e *KVEntry) Subject() string {
	return "$KV." + e.Bucket + "." + e.Key
}

// KVChange is one change of a key seen by a bucket watch.
type KVChange struct {
	// Key is the key that changed.
	Key string

	// Operation is put, delete or purge.
	Operation string

	// Revision is the revision the change created.
	Revision uint64

	// Created is when the change was stored.
	Created time.Time

	// Value is the stored value, or its beginning when a watch cuts it.
	Value []byte

	// Size is the size of the whole value in bytes.
	Size int
}

// KVKeysQuery narrows a listing of a bucket's keys.
type KVKeysQuery struct {
	// Filter is a NATS subject pattern over key names; empty lists every key.
	Filter string

	// Contains is text the names contain, in any case.
	Contains string

	// IncludeDeleted lists the deleted and purged keys the bucket still has a marker of.
	IncludeDeleted bool

	// Limit caps the number of keys returned; zero or less applies the default.
	Limit int
}

// KVKey is a key in a listing of a bucket.
type KVKey struct {
	// Name is the name of the key.
	Name string

	// Operation is what its last revision did: put, or delete or purge for a key that is gone.
	Operation string
}

// KVKeyList is one listing of a bucket's keys.
type KVKeyList struct {
	// Keys are the first matching keys by name.
	Keys []KVKey

	// Total is how many keys match, those past the limit included.
	Total int

	// Incomplete reports that the bucket has too many keys to read them all, so others may match too.
	Incomplete bool
}

// ObjectBucketConfig is the config of a new Object Store bucket.
type ObjectBucketConfig struct {
	// Bucket is the bucket name (required).
	Bucket string `normalize:"trim"`

	// Description is an optional bucket description.
	Description string `normalize:"trim"`

	// MaxBytes is the maximum total bucket size in bytes.
	MaxBytes int64

	// TTL is the time-to-live for objects.
	TTL time.Duration

	// Storage is the storage type.
	Storage StorageType

	// Replicas is the number of replicas.
	Replicas int

	// Placement specifies cluster placement preferences.
	Placement *Placement

	// Metadata is custom key-value metadata.
	Metadata map[string]string

	// Compression turns on S2 compression of the bucket's stream.
	Compression bool
}

// ObjectBucketInfo is the current state of an Object Store bucket.
type ObjectBucketInfo struct {
	// Bucket is the bucket name.
	Bucket string

	// Description is the bucket description.
	Description string

	// Size is the total size in bytes.
	Size uint64

	// Objects is the number of objects in the bucket, nil when they could not be counted.
	Objects *uint64

	// Storage is the storage type.
	Storage StorageType

	// Replicas is the number of replicas.
	Replicas int

	// Sealed indicates if the bucket is sealed (read-only).
	Sealed bool

	// IsCompressed indicates if the bucket uses compression.
	IsCompressed bool

	// Metadata is custom key-value metadata.
	Metadata map[string]string
}

// ObjectInfo is metadata and state for one object in an Object Store.
type ObjectInfo struct {
	// Name is the object name.
	Name string

	// Description is the object description.
	Description string

	// Size is the object size in bytes.
	Size uint64

	// Chunks is the number of chunks.
	Chunks uint32

	// ModTime is the last modification time.
	ModTime time.Time

	// Digest is the SHA-256 digest of the object.
	Digest string

	// NUID is the unique identifier.
	NUID string

	// Deleted indicates if the object is deleted.
	Deleted bool

	// Headers are custom headers.
	Headers map[string][]string

	// Metadata is custom key-value metadata.
	Metadata map[string]string

	// Link is set when this entry links to another object or bucket.
	Link *ObjectLink
}

// ObjectLink is a reference from one object to another object or bucket.
type ObjectLink struct {
	// Bucket is the name of the Object Store bucket the link points to.
	Bucket string

	// Name is the linked object's name; empty for a bucket link.
	Name string
}

// ObjectMeta is the client-supplied metadata for an object upload.
type ObjectMeta struct {
	// Name is the object name (required).
	Name string `normalize:"trim"`

	// Description is an optional object description.
	Description string `normalize:"trim"`

	// Headers are custom headers.
	Headers map[string][]string

	// Metadata is custom key-value metadata.
	Metadata map[string]string

	// NUID names the new version, so that a caller who lost the answer can tell whether it was stored; empty picks one.
	NUID string

	// Create stores the object only when the bucket has none of that name; a deleted one does not count.
	Create bool

	// Replaces is the NUID of the version to replace: the call fails when the bucket holds
	// another one. The new version keeps the headers and metadata of the old one, and its description unless it has one.
	Replaces string
}
