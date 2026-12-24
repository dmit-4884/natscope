// Management types for streams, consumers, KV, and Object stores

import type { Int } from '@/utils/numbers'
import type { DecodeNotes } from './decode'
import type { ConsumerInfo, PriorityPolicy, StreamPlacement, StreamRePublish, StreamSource } from './nats'

// Stream Types

/** `keep` and `seq` exclude each other. */
export interface StreamPurgeRequest {
  filter?: string
  keep?: Int
  /** The purge stops before this sequence. */
  seq?: Int
}

export interface OverLimits {
  messages: number
  /** The number is an estimate. */
  approximate: boolean
}

// Consumer Types

/** The settings of a consumer, under the names NATS uses. */
export interface ConsumerCreateRequest {
  name: string
  /** NATS removes it after a while without use; it may go without a name. */
  ephemeral?: boolean
  description?: string
  filter_subjects?: string[]
  deliver_policy?: 'all' | 'last' | 'new' | 'by_start_sequence' | 'by_start_time' | 'last_per_subject'
  opt_start_seq?: Int
  opt_start_time?: string
  replay_policy?: 'instant' | 'original'
  headers_only?: boolean
  ack_policy?: 'none' | 'all' | 'explicit'
  ack_wait?: number
  backoff?: number[]
  max_deliver?: number
  max_ack_pending?: number
  sample_freq?: string
  // Push consumers
  deliver_subject?: string
  deliver_group?: string
  idle_heartbeat?: number
  flow_control?: boolean
  rate_limit_bps?: Int
  // Pull consumers
  max_waiting?: number
  max_batch?: number
  max_bytes?: Int
  max_expires?: number
  priority_policy?: PriorityPolicy
  priority_groups?: string[]
  priority_timeout?: number
  inactive_threshold?: number
  num_replicas?: number
  mem_storage?: boolean
  metadata?: Record<string, string>
}

/** The changed settings; one that is absent stays as it is. */
export type ConsumerUpdateRequest = Partial<
  Omit<
    ConsumerCreateRequest,
    | 'name'
    | 'ephemeral'
    | 'deliver_policy'
    | 'opt_start_seq'
    | 'opt_start_time'
    | 'replay_policy'
    | 'ack_policy'
    | 'idle_heartbeat'
    | 'flow_control'
    | 'max_waiting'
    | 'mem_storage'
  >
>

export interface ConsumerPauseResponse {
  paused: boolean
  pause_until?: string
  pause_remaining?: number
}

export interface ConsumerResetResponse {
  reset_seq: number
  consumer?: ConsumerInfo
}

// KeyValue Types

export interface KVBucketConfig {
  bucket: string
  description?: string
  max_value_size?: number
  history?: number
  ttl?: number
  max_bytes?: Int
  storage?: 'file' | 'memory'
  num_replicas?: number
  placement?: StreamPlacement
  compression?: boolean
  metadata?: Record<string, string>
  mirror?: StreamSource
  sources?: StreamSource[]
  republish?: StreamRePublish
  limit_marker_ttl?: number
}

/** The settings of a bucket that can change; an update holds the changed ones. */
export type KVBucketUpdate = Pick<
  KVBucketConfig,
  'description' | 'max_value_size' | 'max_bytes' | 'history' | 'ttl' | 'num_replicas' | 'compression' | 'limit_marker_ttl' | 'metadata'
>

export interface KVBucketInfo {
  bucket: string
  description?: string
  values: number
  bytes: number
  history: number
  ttl?: number
  storage: string
  num_replicas: number
  is_compressed?: boolean
  metadata?: Record<string, string>
  max_value_size: number
  max_bytes: Int
  limit_marker_ttl?: number
  mirror_of?: string
  /** The info of the stream behind the bucket; an update names it as what the edit started from. */
  raw_json: string
}

/** What a revision of a key did; the last one of a key that is gone is a delete or a purge. */
export type KVOperation = 'put' | 'delete' | 'purge'

export interface KVKey {
  name: string
  operation: KVOperation
}

export interface KVKeysQuery {
  /** A NATS pattern over the names; empty for every key. */
  filter: string
  /** Text the names contain, in any case. */
  contains: string
  /** Lists the keys that are gone and still have a marker in the bucket. */
  deleted: boolean
  limit: number
}

/** The first keys that match a query, by name. */
export interface KVKeyList {
  keys: KVKey[]
  /** How many match, those past the limit included. */
  total: number
  /** The bucket has too many keys to read them all, so others may match too. */
  incomplete: boolean
}

export interface KVChange {
  key: string
  operation: KVOperation
  revision: number
  created: number
  value: string
  size: number
}

export interface KVWatchFrame {
  changes: KVChange[]
  offline: boolean
  /** Revisions left the bucket without a change that says so; the keys have to be read again. */
  reread: boolean
}

export interface KVEntry {
  bucket: string
  key: string
  value: string // base64 encoded
  revision: number
  created: number // Unix milliseconds
  operation: KVOperation
  /** Set when the $KV.<bucket>.<key> mapping or a detected type applies. */
  decoded?: KVDecodedValue
  ttl?: number
}

export interface KVDecodedValue {
  /** Parsed JSON; a payload that decodes in part keeps that part. */
  data?: unknown
  messageType: string
  sourceId: string
  /** No mapping matched; Natscope detected the type. */
  auto: boolean
  error?: string
  notes: DecodeNotes
}

// Object Store Types

export interface ObjectBucketConfig {
  bucket: string
  description?: string
  max_bytes?: Int
  ttl?: number
  storage?: 'file' | 'memory'
  num_replicas?: number
  placement?: StreamPlacement
  compression?: boolean
  metadata?: Record<string, string>
}

export interface ObjectBucketInfo {
  bucket: string
  description?: string
  size: number
  /** Missing when the server could not count them. */
  objects?: number
  storage: string
  num_replicas: number
  sealed?: boolean
  is_compressed?: boolean
  metadata?: Record<string, string>
}

export interface ObjectInfo {
  name: string
  description?: string
  size: number
  chunks: number
  mod_time: number // Unix milliseconds
  digest: string
  nuid: string
  deleted?: boolean
  headers?: Record<string, string[]>
  metadata?: Record<string, string>
}

// Response Types

export interface ObjectGetResponse {
  data: string // base64 encoded
  info: ObjectInfo
}

export interface PurgeResponse {
  purged: number
}

export interface StatusResponse {
  status: string
}

export interface RevisionResponse {
  revision: number
}
