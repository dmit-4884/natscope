// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

// RetentionPolicy defines the message retention policy for a stream.
type RetentionPolicy int

const (
	RetentionLimits    RetentionPolicy = iota // limits
	RetentionInterest                         // interest
	RetentionWorkQueue                        // workqueue
)

// StorageType defines the storage backend type.
type StorageType int

const (
	StorageFile   StorageType = iota // file
	StorageMemory                    // memory
)

// DiscardPolicy defines what happens when stream limits are reached.
type DiscardPolicy int

const (
	DiscardOld DiscardPolicy = iota // old
	DiscardNew                      // new
)

// StoreCompression defines the compression algorithm for stream storage.
type StoreCompression int

const (
	CompressionNone StoreCompression = iota // none
	CompressionS2                           // s2
)

// PriorityPolicy defines how a pull consumer's priority groups pick clients (NATS 2.11+).
type PriorityPolicy int

const (
	PriorityNone         PriorityPolicy = iota // none
	PriorityPinnedClient                       // pinned_client
	PriorityOverflow                           // overflow
	PriorityPrioritized                        // prioritized
)

// PersistMode defines how stream writes are flushed to storage (NATS 2.12+).
type PersistMode int

const (
	PersistDefault PersistMode = iota // default
	PersistAsync                      // async
)

// DeliverPolicy defines where to start delivering messages from.
type DeliverPolicy int

const (
	DeliverAll             DeliverPolicy = iota // all
	DeliverLast                                 // last
	DeliverNew                                  // new
	DeliverByStartSequence                      // by_start_sequence
	DeliverByStartTime                          // by_start_time
	DeliverLastPerSubject                       // last_per_subject
)

// AckPolicy defines the acknowledgment policy for consumers.
type AckPolicy int

const (
	AckExplicit    AckPolicy = iota // explicit
	AckAll                          // all
	AckNone                         // none
	AckFlowControl                  // flow_control
)

// ReplayPolicy defines how messages are replayed for consumers.
type ReplayPolicy int

const (
	ReplayInstant  ReplayPolicy = iota // instant
	ReplayOriginal                     // original
)
