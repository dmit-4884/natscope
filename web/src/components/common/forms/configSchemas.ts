import { z } from 'zod'
import { DURATION_HINT, parseDuration } from '@/utils/duration'
import { formatCount } from '@/utils/formatters'
import { INT32_MAX, INT32_MIN, INT64_MAX, INT64_MIN, UINT64_MAX, type Int } from '@/utils/numbers'
import type { ConsumerCreateRequest, KVBucketConfig, ObjectBucketConfig, StreamCreateRequest } from '@/types/management'

/** One entry per field of T, so a field added to the type and not here fails the build. */
type FieldsOf<T> = { [K in keyof Required<T>]: z.ZodType }

const text = z.string().optional()
const flag = z.boolean().optional()

function whole<T extends Int>(min: Int, max: Int) {
  return z
    .custom<T>(
      (value) => typeof value === 'bigint' || Number.isInteger(value),
      { message: 'must be a whole number', abort: true },
    )
    .refine((value) => value >= min && value <= max, `must be from ${formatCount(min)} to ${formatCount(max)}`)
    .optional()
}

const int32 = whole<number>(INT32_MIN, INT32_MAX)
const int64 = whole<Int>(INT64_MIN, INT64_MAX)
const uint64 = whole<Int>(0, UINT64_MAX)

/** Nanoseconds inside, text like 30s or 7d outside; a plain number is taken as the nanoseconds of the NATS config. */
const durationValue = z.unknown().transform((value, context) => {
  if (typeof value === 'number' || typeof value === 'bigint') return Number(value)
  const parsed = typeof value === 'string' ? parseDuration(value) : { error: DURATION_HINT }
  if (parsed.error === undefined) return parsed.value
  context.addIssue({ code: 'custom', message: `is not a duration. ${parsed.error}` })
  return z.NEVER
})
const duration = durationValue.optional()
const texts = z.array(z.string()).optional()
const labels = z.record(z.string(), z.string()).optional()
const storage = z.enum(['file', 'memory']).optional()

const placement = z.strictObject({ cluster: text, tags: texts }).optional()
const subjectTransform = z.strictObject({ src: z.string(), dest: z.string() })
const republish = z.strictObject({ src: z.string(), dest: z.string(), headers_only: flag }).optional()
const source = z.strictObject({
  name: z.string(),
  opt_start_seq: uint64,
  opt_start_time: text,
  filter_subject: text,
  external: z.strictObject({ api: z.string(), deliver: text }).optional(),
  subject_transforms: z.array(subjectTransform).optional(),
})

export const streamConfigSchema: z.ZodType<StreamCreateRequest> = z.strictObject({
  name: z.string(),
  description: text,
  subjects: texts,
  retention: z.enum(['limits', 'interest', 'workqueue']).optional(),
  storage,
  discard: z.enum(['old', 'new']).optional(),
  max_msgs: int64,
  max_bytes: int64,
  max_age: duration,
  max_msgs_per_subject: int64,
  max_msg_size: int32,
  max_consumers: int32,
  num_replicas: int32,
  duplicate_window: duration,
  deny_delete: flag,
  deny_purge: flag,
  allow_direct: flag,
  mirror_direct: flag,
  allow_rollup: flag,
  discard_new_per_subject: flag,
  no_ack: flag,
  allow_msg_ttl: flag,
  allow_atomic_publish: flag,
  allow_msg_counter: flag,
  allow_msg_schedules: flag,
  subject_delete_marker_ttl: duration,
  persist_mode: z.enum(['default', 'async']).optional(),
  allow_batch_publish: flag,
  compression: z.enum(['none', 's2']).optional(),
  first_seq: uint64,
  placement,
  mirror: source.optional(),
  sources: z.array(source).optional(),
  republish,
  subject_transform: subjectTransform.optional(),
  consumer_limits: z.strictObject({ inactive_threshold: duration, max_ack_pending: int32 }).optional(),
  metadata: labels,
} satisfies FieldsOf<StreamCreateRequest>)

export const consumerConfigSchema: z.ZodType<ConsumerCreateRequest> = z.strictObject({
  name: text,
  durable_name: text,
  ephemeral: flag,
  description: text,
  deliver_policy: z.enum(['all', 'last', 'new', 'by_start_sequence', 'by_start_time', 'last_per_subject']).optional(),
  opt_start_seq: uint64,
  opt_start_time: text,
  ack_policy: z.enum(['none', 'all', 'explicit']).optional(),
  ack_wait: duration,
  max_deliver: int32,
  backoff: z.array(durationValue).optional(),
  filter_subject: text,
  filter_subjects: texts,
  replay_policy: z.enum(['instant', 'original']).optional(),
  rate_limit_bps: uint64,
  sample_freq: text,
  max_waiting: int32,
  max_ack_pending: int32,
  headers_only: flag,
  max_batch: int32,
  max_expires: duration,
  max_bytes: int64,
  inactive_threshold: duration,
  num_replicas: int32,
  memory_storage: flag,
  metadata: labels,
  deliver_subject: text,
  deliver_group: text,
  flow_control: flag,
  idle_heartbeat: duration,
  priority_policy: z.enum(['none', 'overflow', 'pinned_client', 'prioritized']).optional(),
  priority_groups: texts,
  priority_timeout: duration,
} satisfies FieldsOf<ConsumerCreateRequest>)

export const kvBucketSchema: z.ZodType<KVBucketConfig> = z.strictObject({
  bucket: z.string(),
  description: text,
  max_value_size: int32,
  history: int32,
  ttl: duration,
  max_bytes: int64,
  storage,
  num_replicas: int32,
  placement,
  compression: flag,
  metadata: labels,
  mirror: source.optional(),
  sources: z.array(source).optional(),
  republish,
  limit_marker_ttl: duration,
} satisfies FieldsOf<KVBucketConfig>)

export const objectBucketSchema: z.ZodType<ObjectBucketConfig> = z.strictObject({
  bucket: z.string(),
  description: text,
  max_bytes: int64,
  ttl: duration,
  storage,
  num_replicas: int32,
  placement,
  compression: flag,
  metadata: labels,
} satisfies FieldsOf<ObjectBucketConfig>)
