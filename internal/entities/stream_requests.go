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
