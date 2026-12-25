// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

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
