// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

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
