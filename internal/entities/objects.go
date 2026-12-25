// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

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
