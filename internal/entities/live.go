// Copyright 2026 The Natscope Authors
// SPDX-License-Identifier: MIT

package entities

import "time"

// LiveSubscribeRequest is the input for a live subscription session. Exactly one of Stream and Subjects is set.
type LiveSubscribeRequest struct {
	ConnectionID string
	Stream       *LiveStreamSource
	Subjects     *LiveSubjectsSource

	// Filter keeps other messages out of the feed; they are counted.
	Filter MessageFilter

	// MaxDisplayRate is how many messages per second pass once they met the filter; nil takes the user's setting, 0 is
	// no limit.
	MaxDisplayRate *int32

	// MaxPayloadBytes caps each emitted payload; nil and 0 take the user's setting.
	MaxPayloadBytes *int32

	// Browser is the browser that subscribes; nil does not limit the session.
	Browser *LiveBrowser
}

// LiveStreamSource reads the messages a stream stores.
type LiveStreamSource struct {
	Name          string
	SubjectFilter string

	// FromSequence is where to go on; nil starts with the next message the stream stores.
	FromSequence *uint64

	// StreamCreatedAt is when the stream FromSequence counts in was created; nil when unknown.
	StreamCreatedAt *time.Time

	// SeenAt is when that stream was last seen, see FollowOptions.
	SeenAt *time.Time
}

// LiveSubjectsSource listens on core NATS subjects.
type LiveSubjectsSource struct {
	Subjects []string

	// Exclude are subject patterns whose messages are neither delivered nor counted.
	Exclude []string
}

// LiveBrowser names the browser behind a live call; the tabs of one browser share its few connections.
type LiveBrowser struct {
	ID string

	// TakeOver ends the oldest live call of the browser when it holds as many as it may.
	TakeOver bool
}

// KVWatchRequest asks for the changes of a KeyValue bucket from now on.
type KVWatchRequest struct {
	// ConnectionID names the connection the bucket is on.
	ConnectionID string

	// Bucket is the bucket to watch.
	Bucket string

	// Filter is a NATS pattern over key names; empty watches every key.
	Filter string

	// Browser is the browser that watches; nil does not limit the watch.
	Browser *LiveBrowser
}

// KVWatchEvent is one frame of a KV watch.
type KVWatchEvent struct {
	// Changes are the changes since the last frame, oldest first.
	Changes []KVChange

	// Offline is true while the bucket's stream cannot be reached because its server is down; the watch resumes by
	// itself when the stream is back.
	Offline bool

	// Reread is true when revisions left the bucket without a change that says so.
	Reread bool
}

// LiveEvent is one frame of a live session; at most one field is set, and a frame without any carries nothing.
type LiveEvent struct {
	Started    *LiveStarted
	Batch      *LiveBatch
	Stats      *LiveStats
	Error      *LiveError
	Reload     *LiveReload
	Connection *LiveConnection
}

// LiveStarted is the first event of a session; it comes again when the stream was created anew meanwhile.
type LiveStarted struct {
	// NextSequence is the first sequence the session reads; 0 for core NATS subjects.
	NextSequence uint64

	// StreamCreatedAt is nil for core NATS subjects.
	StreamCreatedAt *time.Time

	// SeenAt is when the stream was seen like this; nil for core NATS subjects.
	SeenAt *time.Time
}

// LiveConnection reports a change of the NATS connection a session runs over.
type LiveConnection struct {
	// Connected is false while the NATS client has lost its server and reconnects.
	Connected bool
}

// LiveBatch carries what came since the previous batch, with the counters as of its last entry.
type LiveBatch struct {
	Entries  []LiveEntry
	Counters LiveCounters
}

// LiveEntry is a message or the gap in its place.
type LiveEntry struct {
	Message *LiveMessage
	Gap     *LiveGap
}

// LiveMessage is a NatsMessage with its payload read as a protobuf message; Decoding is nil without a mapping or a
// detected type.
type LiveMessage struct {
	NatsMessage NatsMessage
	Decoding    *DecodeResult
	// Truncated is set when the server capped the payload for preview; UI loads
	// the full payload via MessagesService.Get(sequence).
	Truncated bool
	// OriginalSize is the byte count of the payload before the cap.
	OriginalSize int
}

// LiveGapReason says why messages are missing.
type LiveGapReason int

const (
	LiveGapUnspecified LiveGapReason = iota
	// LiveGapDisplayRate messages were over the display rate.
	LiveGapDisplayRate
	// LiveGapOverflow messages came faster than they could be passed on, and core NATS keeps no copy.
	LiveGapOverflow
	// LiveGapRemoved messages had left the stream: a consumer took them, or they were deleted or expired.
	LiveGapRemoved
	// LiveGapBacklog messages were passed over, because too many had come since the sequence to go on from.
	LiveGapBacklog
	// LiveGapDisconnected stands for whatever was published while the NATS connection was down.
	LiveGapDisconnected
	// LiveGapRecreated marks a stream that counts its sequences anew.
	LiveGapRecreated
)

// LiveGap stands for messages missing between two entries.
type LiveGap struct {
	Reason LiveGapReason

	// Count is how many are missing; 0 when nobody knows.
	Count uint64

	// FromSequence and ToSequence are the first and the last missing sequence; 0 without them.
	FromSequence uint64
	ToSequence   uint64

	// Since and Until say when the connection was down.
	Since *time.Time
	Until *time.Time
}

// LiveCounters counts what a session did with the messages: Received = delivered + Filtered + Skipped.
type LiveCounters struct {
	Received uint64
	Filtered uint64
	Skipped  uint64

	// Sequence is the last sequence of the stream dealt with, in whatever way.
	Sequence uint64
}

// LiveStats is a periodic stats snapshot for the current session.
type LiveStats struct {
	Counters LiveCounters

	// MessagesPerSecond and BytesPerSecond are nil until they have been measured long enough.
	MessagesPerSecond *float64
	BytesPerSecond    *float64

	// SeenAt is when the session last had a connection to NATS.
	SeenAt time.Time
}

// LiveError is a non-fatal in-stream notification; fatal errors are returned
// from Service.Subscribe directly.
type LiveError struct {
	Code    string
	Message string
	Access  *AccessCheck
}

// LiveReloadCause says what makes messages decode differently.
type LiveReloadCause int

const (
	LiveReloadUnspecified LiveReloadCause = iota
	LiveReloadSchemas
	LiveReloadMappings
)

// LiveReload says that the messages after it are decoded anew.
type LiveReload struct {
	Cause LiveReloadCause
}

// FollowOptions says where to start following a stream.
type FollowOptions struct {
	// SubjectFilter narrows the messages to matching subjects; wildcards allowed, empty follows every subject.
	SubjectFilter string

	// FromSequence is where to go on; 0 starts with the next message the stream stores.
	FromSequence uint64

	// StreamCreatedAt is when the stream FromSequence counts in was created; zero when unknown.
	StreamCreatedAt time.Time

	// SeenAt is when that stream was last seen. In another stream of the name, such as that of another server, only the
	// messages stored later are new; zero takes all of them for new.
	SeenAt time.Time

	// MaxBacklog passes over the oldest of more messages than this between FromSequence and the end of the stream.
	MaxBacklog uint64

	// WithoutConsumer reads messages by their sequence even from a stream that a consumer would not change.
	WithoutConsumer bool
}

// FollowEvent is one step of following a stream; exactly one of Started, Message and Gap is set.
type FollowEvent struct {
	Started *LiveStarted
	Message *NatsMessage
	Gap     *LiveGap

	// Sequence is the last sequence dealt with, this event included.
	Sequence uint64
}
