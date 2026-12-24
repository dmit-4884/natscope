import { timestampFromDate, type Timestamp } from '@bufbuild/protobuf/wkt'
import { durToNanos, nanosToDur, tsToMillis } from '@/utils/timestamp'
import { encodeBytesToBase64 } from '@/utils/base64'
import { toInt, type Int } from '@/utils/numbers'
import { toWireSequence } from '@/shared/domain/sequence'
import type {
  StreamInfo,
  StreamConfig,
  StreamConfigPatch,
  StreamConsumerLimits,
  StreamPlacement,
  StreamRePublish,
  StreamSource,
  SubjectTransform,
  ConsumerInfo,
} from '../types/nats'
import type {
  StreamPurgeRequest,
  OverLimits,
  ConsumerCreateRequest,
  ConsumerUpdateRequest,
  ConsumerPauseResponse,
  ConsumerResetResponse,
  KVBucketConfig,
  KVBucketInfo,
  KVBucketUpdate,
  KVDecodedValue,
  KVEntry,
  KVKeyList,
  KVKeysQuery,
  KVOperation,
  KVWatchFrame,
  ObjectBucketConfig,
  ObjectBucketInfo,
  ObjectInfo,
  ObjectGetResponse,
  PurgeResponse,
  StatusResponse,
  RevisionResponse,
} from '../types/management'
import type { LiveBrowser } from '../gen/services/grpc/nats/v1/live/nats_live_service_pb'
import type { KVBucketInfo as PbKVBucketInfo, KVEntry as PbKVEntry } from '../gen/types/nats/nats_kv_pb'
import { toDecodedPayload } from './decode'
import { framingToProto, type Framing } from './framing'
import { liveClient, managementClient } from './grpc/clients'
import { toStreamInfo, toConsumerInfo, RETENTION_INT, STORAGE_INT, STORAGE_STR, DISCARD_INT, COMPRESSION_INT, PERSIST_MODE_INT, DELIVER_POLICY_INT, ACK_POLICY_INT, REPLAY_POLICY_INT, PRIORITY_POLICY_INT } from './streams'

function toPlacementInit(p: StreamPlacement) {
  return { cluster: p.cluster ?? '', tags: p.tags ?? [] }
}

function toStreamSourceInit(s: StreamSource) {
  return {
    name: s.name,
    optStartSeq: s.opt_start_seq != null ? BigInt(s.opt_start_seq) : BigInt(0),
    optStartTime: s.opt_start_time,
    filterSubject: s.filter_subject ?? '',
    subjectTransforms: (s.subject_transforms ?? []).map((t) => ({ source: t.src, destination: t.dest })),
    external: s.external
      ? { apiPrefix: s.external.api, deliverPrefix: s.external.deliver ?? '' }
      : undefined,
  }
}

function toStreamSourceRefInit(s: StreamSource) {
  return {
    name: s.name,
    optStartSeq: s.opt_start_seq != null ? BigInt(s.opt_start_seq) : BigInt(0),
    optStartTime: s.opt_start_time ? timestampFromDate(new Date(s.opt_start_time)) : undefined,
    filterSubject: s.filter_subject ?? '',
    subjectTransforms: (s.subject_transforms ?? []).map(toSubjectTransformInit),
    external: s.external
      ? { apiPrefix: s.external.api, deliverPrefix: s.external.deliver ?? '' }
      : undefined,
  }
}

function toRePublishInit(r: StreamRePublish) {
  return { src: r.src, dest: r.dest, headersOnly: r.headers_only ?? false }
}

function toSubjectTransformInit(t: SubjectTransform) {
  return { source: t.src, destination: t.dest }
}

function toConsumerLimitsInit(l: StreamConsumerLimits) {
  return {
    inactiveThreshold: l.inactive_threshold != null ? nanosToDur(l.inactive_threshold) : undefined,
    maxAckPending: l.max_ack_pending ?? 0,
  }
}

export async function createStream(
  connectionId: string,
  config: StreamConfig
): Promise<StreamInfo> {
  const response = await managementClient.createStream({
    connectionId,
    name: config.name,
    description: config.description ?? '',
    subjects: config.subjects ?? [],
    retention: RETENTION_INT[config.retention ?? ''] ?? 0,
    storage: STORAGE_INT[config.storage ?? ''] ?? 0,
    discard: DISCARD_INT[config.discard ?? ''] ?? 0,
    maxMsgs: config.max_msgs != null ? BigInt(config.max_msgs) : BigInt(0),
    maxBytes: config.max_bytes != null ? BigInt(config.max_bytes) : BigInt(0),
    maxAge: config.max_age != null ? nanosToDur(config.max_age) : undefined,
    maxMsgsPerSubject: config.max_msgs_per_subject != null ? BigInt(config.max_msgs_per_subject) : BigInt(0),
    maxMsgSize: config.max_msg_size ?? 0,
    maxConsumers: config.max_consumers ?? 0,
    replicas: config.num_replicas ?? 0,
    duplicates: config.duplicate_window != null ? nanosToDur(config.duplicate_window) : undefined,
    denyDelete: config.deny_delete ?? false,
    denyPurge: config.deny_purge ?? false,
    allowRollup: config.allow_rollup_hdrs ?? false,
    allowDirect: config.allow_direct ?? false,
    mirrorDirect: config.mirror_direct ?? false,
    discardNewPerSubject: config.discard_new_per_subject ?? false,
    noAck: config.no_ack ?? false,
    allowMsgTtl: config.allow_msg_ttl ?? false,
    allowAtomicPublish: config.allow_atomic ?? false,
    allowMsgCounter: config.allow_msg_counter ?? false,
    allowMsgSchedules: config.allow_msg_schedules ?? false,
    subjectDeleteMarkerTtl: config.subject_delete_marker_ttl ? nanosToDur(config.subject_delete_marker_ttl) : undefined,
    persistMode: PERSIST_MODE_INT[config.persist_mode ?? ''] ?? 0,
    allowBatchPublish: config.allow_batched ?? false,
    compression: COMPRESSION_INT[config.compression ?? ''] ?? 0,
    firstSeq: config.first_seq != null ? BigInt(config.first_seq) : BigInt(0),
    placement: config.placement ? toPlacementInit(config.placement) : undefined,
    mirror: config.mirror ? toStreamSourceInit(config.mirror) : undefined,
    sources: (config.sources ?? []).map(toStreamSourceInit),
    subjectTransform: config.subject_transform ? toSubjectTransformInit(config.subject_transform) : undefined,
    republish: config.republish ? toRePublishInit(config.republish) : undefined,
    consumerLimits: config.consumer_limits ? toConsumerLimitsInit(config.consumer_limits) : undefined,
    metadata: config.metadata ?? {},
  })
  return toStreamInfo(response.stream!)
}

export async function updateStream(
  connectionId: string,
  name: string,
  config: StreamConfigPatch,
  /** The info the edit started from. The server refuses the update when the configuration changed since. */
  expectedInfo?: string,
): Promise<StreamInfo> {
  // Unset leaves a setting alone; an empty message clears it.
  const response = await managementClient.updateStream({
    connectionId,
    streamName: name,
    description: config.description ?? undefined,
    subjects: config.subjects ? { values: config.subjects } : undefined,
    retention: config.retention ? RETENTION_INT[config.retention] : undefined,
    discard: config.discard ? DISCARD_INT[config.discard] : undefined,
    replicas: config.num_replicas ?? undefined,
    compression: config.compression ? COMPRESSION_INT[config.compression] : undefined,
    ...toLimitsInit(config),
    maxMsgSize: config.max_msg_size ?? undefined,
    maxConsumers: config.max_consumers ?? undefined,
    duplicates: config.duplicate_window != null ? nanosToDur(config.duplicate_window) : undefined,
    denyDelete: config.deny_delete ?? undefined,
    denyPurge: config.deny_purge ?? undefined,
    allowDirect: config.allow_direct ?? undefined,
    mirrorDirect: config.mirror_direct ?? undefined,
    allowRollup: config.allow_rollup_hdrs ?? undefined,
    discardNewPerSubject: config.discard_new_per_subject ?? undefined,
    noAck: config.no_ack ?? undefined,
    allowMsgTtl: config.allow_msg_ttl ?? undefined,
    subjectDeleteMarkerTtl: config.subject_delete_marker_ttl != null ? nanosToDur(config.subject_delete_marker_ttl) : undefined,
    allowAtomicPublish: config.allow_atomic ?? undefined,
    allowBatchPublish: config.allow_batched ?? undefined,
    allowMsgSchedules: config.allow_msg_schedules ?? undefined,
    placement: config.placement === null ? {} : config.placement && toPlacementInit(config.placement),
    sources: config.sources ? { values: config.sources.map(toStreamSourceInit) } : undefined,
    republish: config.republish === null ? {} : config.republish && toRePublishInit(config.republish),
    subjectTransform: config.subject_transform === null ? {} : config.subject_transform && toSubjectTransformInit(config.subject_transform),
    consumerLimits: config.consumer_limits === null ? {} : config.consumer_limits && toConsumerLimitsInit(config.consumer_limits),
    metadata: config.metadata ? { values: config.metadata } : undefined,
    expectedInfo,
  })
  return toStreamInfo(response.stream!)
}

/** The limits that decide how many messages a stream keeps. */
function toLimitsInit(limits: StreamConfigPatch) {
  return {
    maxMsgs: limits.max_msgs != null ? BigInt(limits.max_msgs) : undefined,
    maxBytes: limits.max_bytes != null ? BigInt(limits.max_bytes) : undefined,
    maxAge: limits.max_age != null ? nanosToDur(limits.max_age) : undefined,
    maxMsgsPerSubject: limits.max_msgs_per_subject != null ? BigInt(limits.max_msgs_per_subject) : undefined,
  }
}

/** How many stored messages the server removes as soon as `patch` is saved. */
export async function countOverLimits(connectionId: string, streamName: string, patch: StreamConfigPatch, signal?: AbortSignal): Promise<OverLimits> {
  const response = await managementClient.countOverLimits({
    connectionId,
    streamName,
    ...toLimitsInit(patch),
    discard: patch.discard ? DISCARD_INT[patch.discard] : undefined,
    retention: patch.retention ? RETENTION_INT[patch.retention] : undefined,
  }, { signal })
  return { messages: Number(response.messages), approximate: response.approximate }
}

export async function deleteStream(
  connectionId: string,
  name: string
): Promise<void> {
  await managementClient.deleteStream({ connectionId, streamName: name })
}

function toPurgeInit(connectionId: string, streamName: string, options: StreamPurgeRequest) {
  return {
    connectionId,
    streamName,
    filter: options.filter,
    sequence: options.seq != null ? BigInt(options.seq) : undefined,
    keep: options.keep != null ? BigInt(options.keep) : undefined,
  }
}

export async function purgeStream(connectionId: string, name: string, options: StreamPurgeRequest = {}): Promise<PurgeResponse> {
  const response = await managementClient.purgeStream(toPurgeInit(connectionId, name, options))
  return { purged: Number(response.purged) }
}

/** How many messages a purge with these options would remove now. */
export async function countPurge(connectionId: string, name: string, options: StreamPurgeRequest, signal?: AbortSignal): Promise<number> {
  const response = await managementClient.countPurge(toPurgeInit(connectionId, name, options), { signal })
  return Number(response.messages)
}

export async function sealStream(
  connectionId: string,
  name: string
): Promise<StatusResponse> {
  await managementClient.sealStream({ connectionId, streamName: name })
  return { status: 'ok' }
}

/**
 * Delete one message by sequence. `secure` overwrites data before removal.
 * Rejects FailedPrecondition on deny_delete, NotFound on missing sequence.
 */
export async function deleteMessage(
  connectionId: string,
  streamName: string,
  sequence: number,
  secure: boolean
): Promise<void> {
  await managementClient.deleteMessage({
    connectionId,
    streamName,
    sequence: toWireSequence(sequence),
    secure,
  })
}

export async function listConsumers(
  connectionId: string,
  streamName: string,
  signal?: AbortSignal,
): Promise<ConsumerInfo[]> {
  const response = await managementClient.listConsumers({
    connectionId,
    streamName,
  }, { signal })
  return response.consumers.map(toConsumerInfo)
}

/** Servers before 2.10 know a single filter only, so one goes as such; an empty text removes the filter. */
function filtersToSend(subjects: string[]): { filterSubject?: string; filterSubjects?: string[] } {
  return subjects.length > 1 ? { filterSubjects: subjects } : { filterSubject: subjects[0] ?? '' }
}

export async function createConsumer(
  connectionId: string,
  streamName: string,
  config: ConsumerCreateRequest
): Promise<ConsumerInfo> {
  const response = await managementClient.createConsumer({
    connectionId,
    streamName,
    name: config.name,
    description: config.description ?? '',
    deliverPolicy: DELIVER_POLICY_INT[config.deliver_policy ?? ''] ?? 0,
    optStartSeq: config.opt_start_seq != null ? BigInt(config.opt_start_seq) : BigInt(0),
    optStartTime: config.opt_start_time ?? '',
    ackPolicy: ACK_POLICY_INT[config.ack_policy ?? ''] ?? 0,
    ackWait: config.ack_wait != null ? nanosToDur(config.ack_wait) : undefined,
    maxDeliver: config.max_deliver ?? 0,
    backOff: (config.backoff ?? []).map(nanosToDur),
    ...filtersToSend(config.filter_subjects ?? []),
    replayPolicy: REPLAY_POLICY_INT[config.replay_policy ?? ''] ?? 0,
    rateLimit: config.rate_limit_bps != null ? BigInt(config.rate_limit_bps) : BigInt(0),
    sampleFrequency: config.sample_freq ?? '',
    maxWaiting: config.max_waiting ?? 0,
    maxAckPending: config.max_ack_pending ?? 0,
    headersOnly: config.headers_only ?? false,
    maxRequestBatch: config.max_batch ?? 0,
    maxRequestMaxBytes: config.max_bytes != null ? BigInt(config.max_bytes) : BigInt(0),
    maxRequestExpires: config.max_expires != null ? nanosToDur(config.max_expires) : undefined,
    inactiveThreshold: config.inactive_threshold != null ? nanosToDur(config.inactive_threshold) : undefined,
    replicas: config.num_replicas ?? 0,
    memoryStorage: config.mem_storage ?? false,
    metadata: config.metadata ?? {},
    deliverSubject: config.deliver_subject ?? '',
    deliverGroup: config.deliver_group ?? '',
    flowControl: config.flow_control ?? false,
    idleHeartbeat: config.idle_heartbeat != null ? nanosToDur(config.idle_heartbeat) : undefined,
    ephemeral: config.ephemeral ?? false,
    priorityPolicy: PRIORITY_POLICY_INT[config.priority_policy ?? 'none'],
    priorityGroups: config.priority_groups ?? [],
    pinnedTtl: config.priority_timeout ? nanosToDur(config.priority_timeout) : undefined,
  })
  return toConsumerInfo(response.consumer!)
}

export async function updateConsumer(
  connectionId: string,
  streamName: string,
  consumerName: string,
  config: ConsumerUpdateRequest,
  /** The info the edit started from. The server refuses the update when the configuration changed since. */
  expectedInfo?: string,
): Promise<ConsumerInfo> {
  const response = await managementClient.updateConsumer({
    connectionId,
    streamName,
    consumerName,
    description: config.description,
    ackWait: config.ack_wait != null ? nanosToDur(config.ack_wait) : undefined,
    maxDeliver: config.max_deliver,
    maxAckPending: config.max_ack_pending,
    rateLimit: config.rate_limit_bps != null ? BigInt(config.rate_limit_bps) : undefined,
    sampleFrequency: config.sample_freq,
    maxRequestBatch: config.max_batch,
    maxRequestMaxBytes: config.max_bytes != null ? BigInt(config.max_bytes) : undefined,
    maxRequestExpires: config.max_expires != null ? nanosToDur(config.max_expires) : undefined,
    inactiveThreshold: config.inactive_threshold != null ? nanosToDur(config.inactive_threshold) : undefined,
    backOff: config.backoff && { values: config.backoff.map(nanosToDur) },
    metadata: config.metadata && { values: config.metadata },
    ...(config.filter_subjects && filtersToSend(config.filter_subjects)),
    headersOnly: config.headers_only,
    replicas: config.num_replicas,
    deliverSubject: config.deliver_subject,
    deliverGroup: config.deliver_group,
    priorityPolicy: config.priority_policy != null ? PRIORITY_POLICY_INT[config.priority_policy] : undefined,
    priorityGroups: config.priority_groups?.length ? config.priority_groups : [],
    pinnedTtl: config.priority_timeout != null ? nanosToDur(config.priority_timeout) : undefined,
    expectedInfo,
  })
  return toConsumerInfo(response.consumer!)
}

export async function deleteConsumer(
  connectionId: string,
  streamName: string,
  consumerName: string
): Promise<void> {
  await managementClient.deleteConsumer({
    connectionId,
    streamName,
    consumerName,
  })
}

export async function pauseConsumer(
  connectionId: string,
  streamName: string,
  consumerName: string,
  pauseUntil: Date
): Promise<ConsumerPauseResponse> {
  const response = await managementClient.pauseConsumer({
    connectionId,
    streamName,
    consumerName,
    pauseUntil: pauseUntil.toISOString(),
  })
  return {
    paused: response.paused,
    pause_until: response.pauseUntil || undefined,
  }
}

export async function resetConsumer(
  connectionId: string,
  streamName: string,
  consumerName: string,
  sequence?: Int
): Promise<ConsumerResetResponse> {
  const response = await managementClient.resetConsumer({
    connectionId,
    streamName,
    consumerName,
    sequence: sequence != null ? BigInt(sequence) : undefined,
  })
  return {
    reset_seq: Number(response.resetSeq),
    consumer: response.consumer ? toConsumerInfo(response.consumer) : undefined,
  }
}

export async function unpinConsumer(
  connectionId: string,
  streamName: string,
  consumerName: string,
  group: string
): Promise<void> {
  await managementClient.unpinConsumer({ connectionId, streamName, consumerName, group })
}

export async function resumeConsumer(
  connectionId: string,
  streamName: string,
  consumerName: string
): Promise<StatusResponse> {
  await managementClient.resumeConsumer({
    connectionId,
    streamName,
    consumerName,
  })
  return { status: 'ok' }
}

function toKVBucketInfo(b: PbKVBucketInfo): KVBucketInfo {
  return {
    bucket: b.bucket,
    description: b.description || undefined,
    values: Number(b.values),
    bytes: Number(b.bytes),
    history: b.history,
    ttl: durToNanos(b.ttl) || undefined,
    storage: STORAGE_STR[b.storage] ?? 'file',
    num_replicas: b.numReplicas,
    is_compressed: b.isCompressed || undefined,
    metadata: Object.keys(b.metadata).length > 0 ? b.metadata : undefined,
    max_value_size: b.maxValueSize,
    max_bytes: toInt(b.maxBytes),
    limit_marker_ttl: durToNanos(b.limitMarkerTtl) || undefined,
    mirror_of: b.mirrorOf || undefined,
    raw_json: b.raw,
  }
}

export async function updateKVBucket(
  connectionId: string,
  bucket: string,
  changes: KVBucketUpdate,
  /** The info the edit started from. The server refuses the update when the settings changed since. */
  expectedInfo?: string,
): Promise<KVBucketInfo> {
  const response = await managementClient.updateKVBucket({
    connectionId,
    bucket,
    description: changes.description,
    maxValueSize: changes.max_value_size,
    maxBytes: changes.max_bytes != null ? BigInt(changes.max_bytes) : undefined,
    history: changes.history,
    ttl: changes.ttl != null ? nanosToDur(changes.ttl) : undefined,
    numReplicas: changes.num_replicas,
    compression: changes.compression,
    limitMarkerTtl: changes.limit_marker_ttl != null ? nanosToDur(changes.limit_marker_ttl) : undefined,
    metadata: changes.metadata && { values: changes.metadata },
    expectedInfo,
  })
  return toKVBucketInfo(response.bucket!)
}

export async function listKVBuckets(
  connectionId: string,
  signal?: AbortSignal,
): Promise<KVBucketInfo[]> {
  const response = await managementClient.listKVBuckets({ connectionId }, { signal })
  return response.buckets.map(toKVBucketInfo)
}

export async function getKVBucket(connectionId: string, bucket: string, signal?: AbortSignal): Promise<KVBucketInfo> {
  const response = await managementClient.getKVBucket({ connectionId, bucket }, { signal })
  return toKVBucketInfo(response.bucket!)
}

export async function createKVBucket(
  connectionId: string,
  config: KVBucketConfig
): Promise<KVBucketInfo> {
  const response = await managementClient.createKVBucket({
    connectionId,
    config: {
      bucket: config.bucket,
      description: config.description ?? '',
      maxValueSize: config.max_value_size ?? 0,
      history: config.history ?? 0,
      ttl: config.ttl != null ? nanosToDur(config.ttl) : undefined,
      maxBytes: config.max_bytes != null ? BigInt(config.max_bytes) : BigInt(0),
      storage: STORAGE_INT[config.storage ?? ''] ?? 0,
      numReplicas: config.num_replicas ?? 0,
      metadata: config.metadata ?? {},
      compression: config.compression ?? false,
      limitMarkerTtl: config.limit_marker_ttl ? nanosToDur(config.limit_marker_ttl) : undefined,
      placement: config.placement ? toPlacementInit(config.placement) : undefined,
      mirror: config.mirror ? toStreamSourceRefInit(config.mirror) : undefined,
      sources: (config.sources ?? []).map(toStreamSourceRefInit),
      republish: config.republish ? toRePublishInit(config.republish) : undefined,
    },
  })
  return toKVBucketInfo(response.bucket!)
}

export async function purgeKVBucket(connectionId: string, bucket: string): Promise<void> {
  await managementClient.purgeKVBucket({ connectionId, bucket })
}

export async function deleteKVBucket(
  connectionId: string,
  bucket: string
): Promise<void> {
  await managementClient.deleteKVBucket({ connectionId, bucket })
}

export async function listKVKeys(connectionId: string, bucket: string, query: KVKeysQuery, signal?: AbortSignal): Promise<KVKeyList> {
  const { filter, contains, deleted, limit } = query
  const response = await managementClient.listKVKeys({ connectionId, bucket, filter, contains, includeDeleted: deleted, limit }, { signal })
  return {
    keys: response.keys.map((key) => ({ name: key.name, operation: key.operation as KVOperation })),
    total: Number(response.total),
    incomplete: response.incomplete,
  }
}

export async function* watchKV(
  connectionId: string,
  bucket: string,
  filter: string,
  signal: AbortSignal,
  browser?: LiveBrowser,
): AsyncGenerator<KVWatchFrame> {
  for await (const event of liveClient.watchKV({ connectionId, bucket, filter, browser }, { signal })) {
    yield {
      changes: event.changes.map((c) => ({
        key: c.key,
        operation: c.operation as KVOperation,
        revision: Number(c.revision),
        created: tsToMillis(c.created),
        value: c.value,
        size: c.size,
      })),
      offline: event.offline,
      reread: event.reread,
    }
  }
}

export async function getKVKey(
  connectionId: string,
  bucket: string,
  key: string,
  signal?: AbortSignal,
): Promise<KVEntry> {
  const response = await managementClient.getKVKey({ connectionId, bucket, key }, { signal })
  return toKVEntry(response.entry!, bucket)
}

function toKVEntry(entry: PbKVEntry, bucket: string): KVEntry {
  return {
    bucket,
    key: entry.key,
    value: entry.value,
    revision: Number(entry.revision),
    created: tsToMillis(entry.created),
    operation: entry.operation as KVOperation,
    decoded: toKVDecodedValue(entry.decoded),
    ttl: durToNanos(entry.ttl) || undefined,
  }
}

function toKVDecodedValue(result: PbKVEntry['decoded']): KVDecodedValue | undefined {
  const { decoded, decoded_auto, decode_error, decode_notes } = toDecodedPayload(result)
  if (!result || !decode_notes) return undefined
  return {
    data: decoded,
    messageType: result.messageType,
    sourceId: result.sourceId,
    auto: !!decoded_auto,
    error: decode_error,
    notes: decode_notes,
  }
}

export async function getKVKeyHistory(
  connectionId: string,
  bucket: string,
  key: string,
  signal?: AbortSignal,
): Promise<KVEntry[]> {
  const response = await managementClient.getKVKeyHistory(
    { connectionId, bucket, key },
    { signal },
  )
  return response.entries.map((entry) => toKVEntry(entry, bucket))
}

/** JSON the server encodes as a Protobuf message before storing it. */
export interface KVProtoValue {
  messageType: string
  sourceId: string
  json: string
  framing?: Framing
  /** Empty uses the source's active schema. */
  fingerprint?: string
}

export function isProtoValue(value: string | Uint8Array | KVProtoValue): value is KVProtoValue {
  return typeof value === 'object' && 'messageType' in value
}

/** Text or bytes the way an entry holds them. */
export function encodeKVValue(value: string | Uint8Array): string {
  return encodeBytesToBase64(typeof value === 'string' ? new TextEncoder().encode(value) : value)
}

/** Stores text, bytes, or JSON the server encodes as a Protobuf message. */
export async function putKVKey(
  connectionId: string,
  bucket: string,
  key: string,
  value: string | Uint8Array | KVProtoValue,
  expectedRevision?: number,
  ttl?: number,
  createOnly = false,
): Promise<RevisionResponse> {
  const payload =
    !isProtoValue(value)
      ? {
          case: 'value' as const,
          value: encodeKVValue(value),
        }
      : {
          case: 'proto' as const,
          value: {
            messageType: value.messageType,
            sourceId: value.sourceId,
            json: value.json,
            framing: framingToProto(value.framing),
            fingerprint: value.fingerprint || undefined,
          },
        }

  const response = await managementClient.putKVKey({
    connectionId,
    bucket,
    key,
    payload,
    revision: expectedRevision != null ? toWireSequence(expectedRevision) : BigInt(0),
    ttl: ttl ? nanosToDur(ttl) : undefined,
    createOnly,
  })
  return { revision: Number(response.revision) }
}

export async function deleteKVKey(
  connectionId: string,
  bucket: string,
  key: string,
  /** The revision the user has seen. The server refuses when the key has another one by now; without it any goes. */
  revision?: number,
): Promise<void> {
  await managementClient.deleteKVKey({ connectionId, bucket, key, revision: revision ? toWireSequence(revision) : undefined })
}

export async function purgeKVKey(
  connectionId: string,
  bucket: string,
  key: string,
  /** The revision the user has seen. The server refuses when the key has another one by now; without it any goes. */
  revision?: number,
): Promise<void> {
  await managementClient.purgeKVKey({ connectionId, bucket, key, revision: revision ? toWireSequence(revision) : undefined })
}

function toObjectBucketInfo(b: { bucket: string; description: string; size: bigint; objects?: bigint; storage: number; numReplicas: number; sealed: boolean; isCompressed: boolean; metadata: Record<string, string> }): ObjectBucketInfo {
  return {
    bucket: b.bucket,
    description: b.description || undefined,
    size: Number(b.size),
    objects: b.objects == null ? undefined : Number(b.objects),
    storage: STORAGE_STR[b.storage] ?? 'file',
    num_replicas: b.numReplicas,
    sealed: b.sealed || undefined,
    is_compressed: b.isCompressed || undefined,
    metadata: Object.keys(b.metadata).length > 0 ? b.metadata : undefined,
  }
}

function toObjectInfo(o: { name: string; description: string; size: bigint; chunks: number; modTime?: Timestamp; digest: string; nuid: string; deleted: boolean; metadata: Record<string, string> }): ObjectInfo {
  return {
    name: o.name,
    description: o.description || undefined,
    size: Number(o.size),
    chunks: o.chunks,
    mod_time: tsToMillis(o.modTime),
    digest: o.digest,
    nuid: o.nuid,
    deleted: o.deleted || undefined,
    metadata: Object.keys(o.metadata).length > 0 ? o.metadata : undefined,
  }
}

export async function listObjectBuckets(
  connectionId: string,
  signal?: AbortSignal,
): Promise<ObjectBucketInfo[]> {
  const response = await managementClient.listObjectBuckets({ connectionId }, { signal })
  return response.buckets.map(toObjectBucketInfo)
}

export async function getObjectBucket(connectionId: string, bucket: string, signal?: AbortSignal): Promise<ObjectBucketInfo> {
  const response = await managementClient.getObjectBucket({ connectionId, bucket }, { signal })
  return toObjectBucketInfo(response.bucket!)
}

export async function createObjectBucket(
  connectionId: string,
  config: ObjectBucketConfig
): Promise<ObjectBucketInfo> {
  const response = await managementClient.createObjectBucket({
    connectionId,
    config: {
      bucket: config.bucket,
      description: config.description ?? '',
      ttl: config.ttl != null ? nanosToDur(config.ttl) : undefined,
      storage: STORAGE_INT[config.storage ?? ''] ?? 0,
      numReplicas: config.num_replicas ?? 0,
      maxBytes: config.max_bytes != null ? BigInt(config.max_bytes) : BigInt(0),
      metadata: config.metadata ?? {},
      placement: config.placement ? toPlacementInit(config.placement) : undefined,
      compression: config.compression ?? false,
    },
  })
  return toObjectBucketInfo(response.bucket!)
}

export async function deleteObjectBucket(
  connectionId: string,
  bucket: string
): Promise<void> {
  await managementClient.deleteObjectBucket({ connectionId, bucket })
}

export async function sealObjectBucket(
  connectionId: string,
  bucket: string
): Promise<StatusResponse> {
  await managementClient.sealObjectBucket({ connectionId, bucket })
  return { status: 'ok' }
}

export async function listObjects(
  connectionId: string,
  bucket: string,
  signal?: AbortSignal,
): Promise<ObjectInfo[]> {
  const response = await managementClient.listObjects({ connectionId, bucket }, { signal })
  return response.objects.map(toObjectInfo)
}

export async function getObject(
  connectionId: string,
  bucket: string,
  name: string,
  signal?: AbortSignal,
): Promise<ObjectGetResponse> {
  const response = await managementClient.getObject({ connectionId, bucket, name }, { signal })
  const data = response.data
  const base64 = data.length > 0
    ? encodeBytesToBase64(data)
    : ''
  return {
    data: base64,
    info: toObjectInfo(response.info!),
  }
}

export async function deleteObject(
  connectionId: string,
  bucket: string,
  name: string
): Promise<void> {
  await managementClient.deleteObject({ connectionId, bucket, name })
}
