import { parseJson } from '@/utils/json'
import { toInt } from '@/utils/numbers'
import { durToNanos, tsToMillis, tsToRfc3339 } from '@/utils/timestamp'
import type { StreamInfo as ProtoStreamInfo, StreamConfig as ProtoStreamConfig, StreamState as ProtoStreamState, ConsumerInfo as ProtoConsumerInfo, ConsumerConfig as ProtoConsumerConfig, ClusterInfo as ProtoClusterInfo, ConsumerLimits as ProtoConsumerLimits, ExternalStream as ProtoExternalStream, StreamSourceRef as ProtoStreamSourceRef, RePublish as ProtoRePublish, StreamRelationEdge as ProtoStreamRelationEdge, PriorityGroupState as ProtoPriorityGroupState, SequenceInfo as ProtoSequenceInfo } from '../gen/types/nats/nats_stream_pb'
import { StreamRelationKind as ProtoStreamRelationKind, StreamNodeKind as ProtoStreamNodeKind } from '../gen/types/nats/nats_stream_pb'
import type { StreamInfo, StreamDetail, StreamConfig, StreamConsumerLimits, StreamState, ConsumerInfo, ConsumerConfig, ClusterInfo, ExternalStreamRef, StreamSource, StreamRePublish, StreamRelations, StreamRelationEdge, StreamRelationKind, StreamNodeKind, PriorityGroupState, PriorityPolicy, SequenceInfo } from '../types/nats'
import { streamsClient } from './grpc/clients'

export interface GetStreamsParams {
  connection_id: string
}

export interface StreamsResponse {
  streams: StreamInfo[]
}

// Enum int→string mappings (match Go entity iota ordering)

const RETENTION_STR: Record<number, StreamConfig['retention']> = { 0: 'limits', 1: 'interest', 2: 'workqueue' }
export const RETENTION_INT: Record<string, number> = { limits: 0, interest: 1, workqueue: 2 }

export const STORAGE_STR: Record<number, StreamConfig['storage']> = { 0: 'file', 1: 'memory' }
export const STORAGE_INT: Record<string, number> = { file: 0, memory: 1 }

const DISCARD_STR: Record<number, StreamConfig['discard']> = { 0: 'old', 1: 'new' }
export const DISCARD_INT: Record<string, number> = { old: 0, new: 1 }

const COMPRESSION_STR: Record<number, StreamConfig['compression']> = { 0: 'none', 1: 's2' }
export const COMPRESSION_INT: Record<string, number> = { none: 0, s2: 1 }

const PERSIST_MODE_STR: Record<number, 'default' | 'async'> = { 0: 'default', 1: 'async' }
export const PERSIST_MODE_INT: Record<string, number> = { default: 0, async: 1 }

const DELIVER_POLICY_STR: Record<number, string> = { 0: 'all', 1: 'last', 2: 'new', 3: 'by_start_sequence', 4: 'by_start_time', 5: 'last_per_subject' }
export const DELIVER_POLICY_INT: Record<string, number> = { all: 0, last: 1, new: 2, by_start_sequence: 3, by_start_time: 4, last_per_subject: 5 }

const ACK_POLICY_STR: Record<number, string> = { 0: 'explicit', 1: 'all', 2: 'none', 3: 'flow_control' }
export const ACK_POLICY_INT: Record<string, number> = { explicit: 0, all: 1, none: 2 }

const PRIORITY_POLICY_STR: Record<number, PriorityPolicy> = { 0: 'none', 1: 'pinned_client', 2: 'overflow', 3: 'prioritized' }
export const PRIORITY_POLICY_INT: Record<PriorityPolicy, number> = { none: 0, pinned_client: 1, overflow: 2, prioritized: 3 }

const REPLAY_POLICY_STR: Record<number, string> = { 0: 'instant', 1: 'original' }
export const REPLAY_POLICY_INT: Record<string, number> = { instant: 0, original: 1 }

// Proto → app type converters

function toClusterInfo(c: ProtoClusterInfo | undefined): ClusterInfo | undefined {
  if (!c) return undefined
  return {
    name: c.name || undefined,
    leader: c.leader || undefined,
    replicas: c.replicas.length > 0 ? c.replicas.map(r => ({
      name: r.name,
      current: r.current,
      offline: r.offline,
      active: durToNanos(r.active),
      lag: Number(r.lag),
    })) : undefined,
  }
}

function toConsumerConfig(c: ProtoConsumerConfig | undefined): ConsumerConfig | undefined {
  if (!c) return undefined
  return {
    durable_name: c.durable || undefined,
    description: c.description || undefined,
    deliver_subject: c.deliverSubject || undefined,
    deliver_group: c.deliverGroup || undefined,
    deliver_policy: DELIVER_POLICY_STR[c.deliverPolicy] || undefined,
    opt_start_seq: toInt(c.optStartSeq) || undefined,
    opt_start_time: c.optStartTime || undefined,
    ack_policy: ACK_POLICY_STR[c.ackPolicy] || undefined,
    ack_wait: durToNanos(c.ackWait) || undefined,
    max_deliver: c.maxDeliver || undefined,
    backoff: c.backOff.length > 0 ? c.backOff.map(durToNanos) : undefined,
    filter_subject: c.filterSubject || undefined,
    filter_subjects: c.filterSubjects.length > 0 ? c.filterSubjects : undefined,
    replay_policy: REPLAY_POLICY_STR[c.replayPolicy] || undefined,
    rate_limit_bps: toInt(c.rateLimit) || undefined,
    sample_freq: c.sampleFrequency || undefined,
    max_waiting: c.maxWaiting || undefined,
    max_ack_pending: c.maxAckPending || undefined,
    flow_control: c.flowControl || undefined,
    idle_heartbeat: durToNanos(c.idleHeartbeat) || undefined,
    headers_only: c.headersOnly || undefined,
    max_batch: c.maxRequestBatch || undefined,
    max_expires: durToNanos(c.maxRequestExpires) || undefined,
    max_bytes: toInt(c.maxRequestMaxBytes) || undefined,
    inactive_threshold: durToNanos(c.inactiveThreshold) || undefined,
    num_replicas: c.replicas || undefined,
    mem_storage: c.memoryStorage || undefined,
    metadata: Object.keys(c.metadata).length > 0 ? c.metadata : undefined,
    priority_policy: c.priorityPolicy ? PRIORITY_POLICY_STR[c.priorityPolicy] : undefined,
    priority_groups: c.priorityGroups.length > 0 ? c.priorityGroups : undefined,
    priority_timeout: durToNanos(c.pinnedTtl) || undefined,
  }
}

function toPriorityGroups(groups: ProtoPriorityGroupState[]): PriorityGroupState[] | undefined {
  if (groups.length === 0) return undefined
  return groups.map((g) => ({
    group: g.group,
    pinned_client_id: g.pinnedClientId || undefined,
    pinned_ts: g.pinnedTs ? tsToMillis(g.pinnedTs) : undefined,
  }))
}

function toSequenceInfo(s: ProtoSequenceInfo | undefined): SequenceInfo {
  return {
    consumer_seq: Number(s?.consumer ?? 0n),
    stream_seq: Number(s?.stream ?? 0n),
    last_active: s?.lastActive ? tsToMillis(s.lastActive) : undefined,
  }
}

export function toConsumerInfo(c: ProtoConsumerInfo): ConsumerInfo {
  let raw: Record<string, unknown> | undefined
  if (c.raw) {
    try { raw = parseJson(c.raw) as Record<string, unknown> } catch { /* ignore */ }
  }
  return {
    name: c.name,
    stream_name: c.stream || undefined,
    config: toConsumerConfig(c.config),
    created: c.created != null ? tsToMillis(c.created) : undefined,
    delivered: toSequenceInfo(c.delivered),
    ack_floor: toSequenceInfo(c.ackFloor),
    num_pending: Number(c.numPending),
    num_ack_pending: c.numAckPending,
    num_redelivered: c.numRedelivered || undefined,
    num_waiting: c.numWaiting || undefined,
    push_bound: c.pushBound || undefined,
    paused: c.paused,
    pause_until: c.pauseUntil ? new Date(tsToMillis(c.pauseUntil)).toISOString() : undefined,
    time_stamp: c.timeStamp ? tsToMillis(c.timeStamp) : undefined,
    cluster: toClusterInfo(c.cluster),
    priority_groups: toPriorityGroups(c.priorityGroups),
    raw,
    raw_json: c.raw || undefined,
  }
}

function toStreamConfig(c: ProtoStreamConfig | undefined): StreamConfig {
  if (!c) return { name: '' }
  return {
    name: c.name,
    description: c.description || undefined,
    subjects: c.subjects.length > 0 ? c.subjects : undefined,
    retention: RETENTION_STR[c.retention],
    storage: STORAGE_STR[c.storage],
    discard: DISCARD_STR[c.discard],
    num_replicas: c.replicas || undefined,
    compression: COMPRESSION_STR[c.compression],
    max_msgs: toInt(c.maxMsgs) || undefined,
    max_bytes: toInt(c.maxBytes) || undefined,
    max_age: durToNanos(c.maxAge) || undefined,
    max_msg_size: c.maxMsgSize || undefined,
    max_msgs_per_subject: toInt(c.maxMsgsPerSubject) || undefined,
    max_consumers: c.maxConsumers || undefined,
    duplicate_window: durToNanos(c.duplicates) || undefined,
    sealed: c.sealed || undefined,
    deny_delete: c.denyDelete || undefined,
    deny_purge: c.denyPurge || undefined,
    allow_direct: c.allowDirect,
    mirror_direct: c.mirrorDirect || undefined,
    allow_rollup_hdrs: c.allowRollup || undefined,
    discard_new_per_subject: c.discardNewPerSubject || undefined,
    no_ack: c.noAck || undefined,
    first_seq: toInt(c.firstSeq) || undefined,
    allow_msg_ttl: c.allowMsgTtl || undefined,
    subject_delete_marker_ttl: durToNanos(c.subjectDeleteMarkerTtl) || undefined,
    allow_atomic: c.allowAtomicPublish || undefined,
    allow_batched: c.allowBatchPublish || undefined,
    allow_msg_counter: c.allowMsgCounter || undefined,
    allow_msg_schedules: c.allowMsgSchedules || undefined,
    persist_mode: PERSIST_MODE_STR[c.persistMode],
    placement: c.placement && {
      cluster: c.placement.cluster || undefined,
      tags: c.placement.tags.length > 0 ? c.placement.tags : undefined,
    },
    mirror: c.mirror && toSource(c.mirror),
    sources: c.sources.length > 0 ? c.sources.map(toSource) : undefined,
    republish: c.republish && toRePublish(c.republish),
    // A cleared transform stays in the stream config as an empty one.
    subject_transform: c.subjectTransform && (c.subjectTransform.source || c.subjectTransform.destination)
      ? { src: c.subjectTransform.source, dest: c.subjectTransform.destination }
      : undefined,
    consumer_limits: toStreamConsumerLimits(c.consumerLimits),
    metadata: Object.keys(c.metadata).length > 0 ? c.metadata : undefined,
  }
}

function toExternal(e: ProtoExternalStream | undefined): ExternalStreamRef | undefined {
  if (!e) return undefined
  return { api: e.apiPrefix, deliver: e.deliverPrefix || undefined }
}

function toSource(s: ProtoStreamSourceRef): StreamSource {
  return {
    name: s.name,
    opt_start_seq: toInt(s.optStartSeq) || undefined,
    opt_start_time: s.optStartTime ? tsToRfc3339(s.optStartTime) : undefined,
    filter_subject: s.filterSubject || undefined,
    subject_transforms: s.subjectTransforms.length > 0
      ? s.subjectTransforms.map(t => ({ src: t.source, dest: t.destination }))
      : undefined,
    external: toExternal(s.external),
  }
}

function toRePublish(r: ProtoRePublish): StreamRePublish {
  return { src: r.src, dest: r.dest, headers_only: r.headersOnly || undefined }
}

function toStreamConsumerLimits(l: ProtoConsumerLimits | undefined): StreamConsumerLimits | undefined {
  if (!l) return undefined
  const inactiveThreshold = durToNanos(l.inactiveThreshold) || undefined
  const maxAckPending = l.maxAckPending || undefined
  if (inactiveThreshold === undefined && maxAckPending === undefined) return undefined
  return { inactive_threshold: inactiveThreshold, max_ack_pending: maxAckPending }
}

function toStreamState(s: ProtoStreamState | undefined): StreamState | undefined {
  if (!s) return undefined
  return {
    messages: Number(s.msgs),
    bytes: Number(s.bytes),
    first_seq: Number(s.firstSeq),
    last_seq: Number(s.lastSeq),
    first_ts: tsToMillis(s.firstTime),
    last_ts: tsToMillis(s.lastTime),
    consumer_count: s.consumers || undefined,
  }
}

export function toStreamInfo(s: ProtoStreamInfo): StreamInfo {
  const state = toStreamState(s.state)
  let raw: Record<string, unknown> | undefined
  if (s.raw) {
    try { raw = parseJson(s.raw) as Record<string, unknown> } catch { /* ignore */ }
  }
  return {
    name: s.config?.name ?? '',
    description: s.config?.description || undefined,
    subjects: s.config?.subjects ?? [],
    messages: state?.messages ?? 0,
    bytes: state?.bytes ?? 0,
    consumer_count: state?.consumer_count ?? 0,
    created: tsToMillis(s.created),
    config: toStreamConfig(s.config),
    state,
    cluster: toClusterInfo(s.cluster),
    raw,
    raw_json: s.raw || undefined,
  }
}

export async function getStreams(
  params: GetStreamsParams,
  signal?: AbortSignal,
): Promise<StreamsResponse> {
  const response = await streamsClient.listStreams({
    connectionId: params.connection_id,
  }, { signal })
  return { streams: response.streams.map(toStreamInfo) }
}

export async function getStreamNames(connectionId: string, signal?: AbortSignal): Promise<string[]> {
  const response = await streamsClient.listStreamNames({ connectionId }, { signal })
  return response.names
}

const RELATION_KIND: Partial<Record<ProtoStreamRelationKind, StreamRelationKind>> = {
  [ProtoStreamRelationKind.SOURCE]: 'source',
  [ProtoStreamRelationKind.MIRROR]: 'mirror',
  [ProtoStreamRelationKind.REPUBLISH]: 'republish',
}

const NODE_KIND: Partial<Record<ProtoStreamNodeKind, StreamNodeKind>> = {
  [ProtoStreamNodeKind.STREAM]: 'stream',
  [ProtoStreamNodeKind.KV]: 'kv',
  [ProtoStreamNodeKind.OBJECT_STORE]: 'object_store',
  [ProtoStreamNodeKind.EXTERNAL]: 'external',
  [ProtoStreamNodeKind.MISSING]: 'missing',
  [ProtoStreamNodeKind.SUBJECT]: 'subject',
}

function toRelationEdge(e: ProtoStreamRelationEdge): StreamRelationEdge | null {
  const kind = RELATION_KIND[e.kind]
  if (!kind) return null
  return {
    kind,
    from: e.from,
    to: e.to,
    source: e.source ? toSource(e.source) : undefined,
    state: e.state ? {
      lag: Number(e.state.lag),
      active_ns: durToNanos(e.state.active),
      error: e.state.error || undefined,
    } : undefined,
    republish: e.republish ? toRePublish(e.republish) : undefined,
  }
}

export async function getStreamRelations(connectionId: string, signal?: AbortSignal): Promise<StreamRelations> {
  const response = await streamsClient.getStreamRelations({ connectionId }, { signal })
  return {
    nodes: response.nodes.map(n => ({
      id: n.id,
      name: n.name,
      kind: NODE_KIND[n.kind] ?? 'stream',
      info: n.info ? toStreamInfo(n.info) : undefined,
      external: toExternal(n.external),
    })),
    edges: response.edges.map(toRelationEdge).filter((e): e is StreamRelationEdge => e !== null),
  }
}

export async function getStreamDetail(
  streamName: string,
  connectionId: string,
  signal?: AbortSignal,
): Promise<StreamDetail> {
  const response = await streamsClient.getStream({
    connectionId,
    streamName,
  }, { signal })
  const info = toStreamInfo(response.stream!)
  return {
    ...info,
    state: info.state ?? { messages: 0, bytes: 0, first_seq: 0, last_seq: 0, first_ts: 0, last_ts: 0 },
    consumers: info.consumers ?? [],
  }
}
