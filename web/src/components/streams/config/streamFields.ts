import { z } from 'zod'
import {
  consumerLimitsSchema,
  placementSchema,
  republishSchema,
  sourceSchema,
  transformSchema,
} from '@/components/common/forms/configSchemas'
import { ONCE_ON, ONLY_AT_CREATION, schemaOf, type FieldDef, type FieldSet } from '@/components/common/forms/fields'
import type { StreamConfig, StreamConsumerLimits, StreamPlacement, StreamRePublish, StreamSource, SubjectTransform } from '@/types/nats'
import { goDuration, NS_PER_MS, NS_PER_SECOND } from '@/utils/duration'
import { acceptingInfo } from '@/utils/jsonConfig'
import { INT32_MAX, INT64_MAX, UINT64_MAX } from '@/utils/numbers'
import { shellQuote as sq } from '@/utils/shell'

export const STREAM_SECTIONS = {
  basic: { label: 'Basic Configuration', layout: 'column' },
  limits: { label: 'Limits', layout: 'grid' },
  retention: { label: 'Retention & Storage', layout: 'grid' },
  advanced: { label: 'Advanced Options', layout: 'grid' },
  placement: { label: 'Placement' },
  mirror: { label: 'Mirror' },
  sources: { label: 'Sources' },
  republish: { label: 'Republish' },
  transform: { label: 'Subject Transform' },
  consumer_limits: { label: 'Consumer Limits' },
  metadata: { label: 'Metadata' },
} as const


type Def = FieldDef<StreamConfig>

const limit = (label: string, cli: string, refusal: RegExp, rest: Partial<Def> = {}): Def => ({
  label, kind: 'number', section: 'limits', help: '-1 for no limit.', min: 1, max: INT64_MAX, unlimited: true, cli, refusal, ...rest,
})

const flag = (label: string, cli: string, help: string, rest: Partial<Def> = {}): Def => ({
  label, kind: 'flag', section: 'advanced', help, cli, ...rest,
})

const onceOn = (key: keyof StreamConfig) => (stored: StreamConfig) => (stored[key] ? ONCE_ON : undefined)

/** A mirror or source the nats CLI can name: anything beyond the name has no flag. */
const isPlain = (source: StreamSource) => Object.entries(source).every(([key, value]) => key === 'name' || value === undefined)

export const STREAM_FIELDS: FieldSet<StreamConfig> = {
  name: {
    label: 'Name', kind: 'text', section: 'basic', placeholder: 'my-stream', help: 'Unique identifier for the stream.',
    locked: ONLY_AT_CREATION, refusal: /stream name/i,
  },
  description: {
    label: 'Description', kind: 'text', section: 'basic', placeholder: 'Optional description', cli: 'description', refusal: /description/i,
  },
  subjects: {
    label: 'Subjects', kind: 'subjects', section: 'basic', help: 'NATS subject patterns (supports wildcards * and >).',
    // The CLI splits a value at its commas.
    cli: (subjects: string[]) => (subjects.some((s) => s.includes(',')) ? null : subjects.map((s) => `--subjects=${sq(s)}`)),
    refusal: /subjects? overlap|invalid subject|duplicate subjects|overlaps with|capturing all subjects|overlap with (jetstream|system) api/i,
  },
  max_msgs: limit('Max Messages', 'max-msgs', /max_msgs\b/i),
  max_bytes: limit('Max Bytes', 'max-bytes', /max.?bytes|max stream bytes|storage resources|memory resources/i, { kind: 'bytes' }),
  max_age: {
    label: 'Max Age', kind: 'duration', section: 'limits', min: 100 * NS_PER_MS, help: 'Like 7d, 12h or 30m. 0 for no limit.',
    cli: 'max-age', refusal: /^(?!.*duplicates).*max age/i,
  },
  max_msg_size: limit('Max Message Size', 'max-msg-size', /max.?(message|msg).?size/i, { kind: 'bytes', max: INT32_MAX }),
  max_msgs_per_subject: limit('Max Messages Per Subject', 'max-msgs-per-subject', /^(?!.*discard).*max.?msgs.?per.?subject/i),
  max_consumers: limit('Max Consumers', 'max-consumers', /max(imum)?.?consumers/i, { max: INT32_MAX }),
  retention: {
    label: 'Retention', kind: 'choice', section: 'retention',
    help: 'Limits keeps messages until a limit is reached. Interest keeps one while a consumer waits for it. Work Queue deletes it once it is acknowledged.',
    options: [
      { value: 'limits', label: 'Limits' },
      { value: 'interest', label: 'Interest' },
      { value: 'workqueue', label: 'Work Queue', cli: 'work', onlyAtCreation: true },
    ],
    locked: (stored) => (stored.retention === 'workqueue' ? 'A work queue cannot change its retention.' : undefined),
    cli: 'retention', refusal: /retention/i,
  },
  storage: {
    label: 'Storage', kind: 'choice', section: 'retention', help: 'File survives a restart of the server, Memory does not.',
    options: [{ value: 'file', label: 'File' }, { value: 'memory', label: 'Memory' }],
    locked: ONLY_AT_CREATION, cli: 'storage', refusal: /storage type|file storage/i,
  },
  discard: {
    label: 'Discard Policy', kind: 'choice', section: 'retention', help: 'A full stream drops its oldest messages (Old) or refuses new ones (New).',
    options: [{ value: 'old', label: 'Old' }, { value: 'new', label: 'New' }],
    cli: 'discard', refusal: /discard (policy|new)(?! per)/i,
  },
  num_replicas: {
    label: 'Replicas', kind: 'number', section: 'retention', min: 1, max: 5, fallback: 1, help: 'Copies in the cluster. A single server keeps one.',
    cli: 'replicas', refusal: /replica/i,
  },
  compression: {
    label: 'Compression', kind: 'choice', section: 'retention', help: 'S2 takes less space for a little CPU time.',
    options: [{ value: 'none', label: 'None' }, { value: 's2', label: 'S2' }],
    cli: 'compression', refusal: /compression/i,
  },
  duplicate_window: {
    label: 'Duplicate Window', kind: 'duration', section: 'advanced', min: 100 * NS_PER_MS,
    help: 'How long a repeated Nats-Msg-Id is dropped, 100ms or more. 0 means the default of the server: 2m, or Max Age if that is shorter. Only a stream with sources or a mirror has none at 0.',
    cli: 'dupe-window', cliOff: 'dupe-window=0', refusal: /duplicates? window/i,
  },
  first_seq: {
    label: 'First Sequence', kind: 'number', section: 'advanced', min: 1, max: UINT64_MAX, fallback: 1,
    help: 'Sequence number of the first message published to the stream.',
    locked: ONLY_AT_CREATION, cli: 'first-sequence', refusal: /first sequence/i,
  },
  sealed: { label: 'Sealed', kind: 'flag', section: 'hidden', help: 'Read-only for good: no message comes in or goes.', locked: 'Use Seal on the Config tab.' },
  deny_delete: flag('Deny Delete', 'deny-delete', 'Single messages cannot be deleted. Stays on for good.', { locked: onceOn('deny_delete'), refusal: /message deletes/i }),
  deny_purge: flag('Deny Purge', 'deny-purge', 'The stream cannot be purged. Stays on for good.', { locked: onceOn('deny_purge'), refusal: /deny purge|purge permission/i }),
  allow_direct: flag('Allow Direct', 'allow-direct', 'Any replica answers reads of single messages.', { cliOff: 'no-allow-direct' }),
  mirror_direct: flag('Mirror Direct Get', 'allow-mirror-direct', 'A mirror answers direct reads for its origin. NATS copies the setting from Allow Direct of an origin it can see.'),
  allow_rollup_hdrs: flag('Allow Rollup', 'allow-rollup', 'A message with a Nats-Rollup header replaces the earlier ones.', { refusal: /roll-?ups/i }),
  discard_new_per_subject: flag('Discard New Per Subject', 'discard-per-subject', 'Refuses new messages of a subject that is full. Needs Discard Policy New and Max Messages Per Subject.', { refusal: /discard new per subject/i }),
  no_ack: flag('No Ack', 'no-ack', 'The stream does not confirm published messages.', { refusal: /no-ack/i }),
  allow_msg_ttl: flag('Allow Per-Message TTL', 'allow-msg-ttl', 'A Nats-TTL header expires single messages. Stays on for good. Requires NATS 2.11+.', {
    requires: 'messageTtl', locked: onceOn('allow_msg_ttl'), refusal: /message TTL/i,
  }),
  subject_delete_marker_ttl: {
    label: 'Delete Marker TTL', kind: 'duration', section: 'advanced', min: NS_PER_SECOND, requires: 'messageTtl',
    help: 'Leaves a marker for this long when Max Age removes the last message of a subject; 1s or more, 0 for none. Turns on per-message TTL and rollups. Requires NATS 2.11+.',
    cli: 'subject-del-markers-ttl', refusal: /delete marker/i,
  },
  allow_atomic: flag('Allow Atomic Publish', 'allow-batch', 'Batches that are stored as a whole or not at all. Requires NATS 2.12+.', { requires: 'atomicPublish', refusal: /atomic/i }),
  allow_batched: flag('Allow Fast Batch Publish', 'allow-fast', 'Fast batches from clients that support them. Requires NATS 2.14+.', { requires: 'batchPublish', refusal: /batch publish/i }),
  allow_msg_counter: flag('Counter Stream', 'allow-counter', 'Every message carries Nats-Incr and the stream keeps a total per subject. Requires NATS 2.12+.', {
    requires: 'msgCounters', locked: ONLY_AT_CREATION, refusal: /counter/i,
  }),
  allow_msg_schedules: flag('Allow Message Schedules', 'allow-schedules', 'Messages with a Nats-Schedule header are published later. Turns on rollups, stays on for good. Requires NATS 2.12+.', {
    requires: 'msgSchedules', locked: onceOn('allow_msg_schedules'), refusal: /schedul/i,
  }),
  persist_mode: {
    label: 'Persist Mode', kind: 'choice', section: 'advanced', requires: 'asyncPersist',
    help: 'Async is faster, but a crash can lose the last writes. Requires NATS 2.12+.',
    options: [{ value: 'default', label: 'Default' }, { value: 'async', label: 'Async' }],
    locked: ONLY_AT_CREATION, cli: 'persist-mode', refusal: /persist mode/i,
  },
  placement: {
    label: 'Placement', kind: 'placement', section: 'placement', help: 'Keeps the stream on one cluster or on servers with these tags.',
    schema: placementSchema,
    cli: ({ cluster, tags = [] }: StreamPlacement) => [...(cluster ? [`--cluster=${sq(cluster)}`] : []), ...tags.map((tag) => `--tag=${sq(tag)}`)],
    refusal: /placement|no suitable peers/i,
  },
  mirror: {
    label: 'Mirror', kind: 'source', section: 'mirror', help: 'An exact copy of one other stream, sequence numbers included.',
    schema: sourceSchema, locked: ONLY_AT_CREATION,
    cli: (mirror: StreamSource) => (isPlain(mirror) ? [`--mirror=${sq(mirror.name)}`] : null),
    refusal: /mirror/i,
  },
  sources: {
    label: 'Sources', kind: 'sources', section: 'sources',
    help: 'Collects the messages of other streams. Removing a source keeps the messages that already came from it.',
    schema: z.array(sourceSchema),
    cli: (sources: StreamSource[]) => (sources.every(isPlain) ? sources.map((source) => `--source=${sq(source.name)}`) : null),
    refusal: /source|detected cycle/i,
  },
  republish: {
    label: 'Republish', kind: 'republish', section: 'republish', help: 'Publishes every stored message again on another subject.',
    schema: republishSchema,
    cli: ({ src, dest, headers_only }: StreamRePublish) => [
      `--republish-source=${sq(src)}`, `--republish-destination=${sq(dest)}`, ...(headers_only ? ['--republish-headers'] : []),
    ],
    refusal: /republish/i,
  },
  subject_transform: {
    label: 'Subject Transform', kind: 'transform', section: 'transform', help: 'Rewrites the subject of a message before it is stored.',
    schema: transformSchema,
    cli: ({ src, dest }: SubjectTransform) => [`--transform-source=${sq(src)}`, `--transform-destination=${sq(dest)}`],
    refusal: /transform/i,
  },
  consumer_limits: {
    label: 'Consumer Limits', kind: 'consumer_limits', section: 'consumer_limits', help: 'The most a consumer of this stream may ask for.',
    schema: consumerLimitsSchema,
    cli: ({ inactive_threshold, max_ack_pending }: StreamConsumerLimits) => [
      ...(inactive_threshold ? [`--limit-consumer-inactive=${goDuration(inactive_threshold)}`] : []),
      ...(max_ack_pending ? [`--limit-consumer-max-pending=${max_ack_pending}`] : []),
    ],
    refusal: /violates consumers/i,
  },
  metadata: {
    label: 'Metadata', kind: 'labels', section: 'metadata', help: 'Your own keys and values. NATS adds its own under _nats.',
    // The CLI ends the key at the first =.
    cli: (labels: Record<string, string>) =>
      Object.keys(labels).some((key) => key.includes('=')) ? null : Object.entries(labels).map(([key, value]) => `--metadata=${sq(`${key}=${value}`)}`),
    refusal: /metadata/i,
  },
}

export const streamConfigSchema = acceptingInfo(schemaOf(STREAM_FIELDS, 'name'))
