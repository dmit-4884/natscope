import { z } from 'zod'
import type { ConsumerCreateRequest, KVBucketConfig, ObjectBucketConfig, StreamCreateRequest } from '@/types/management'

/** One entry per field of T, so a field added to the type and not here fails the build. */
type FieldsOf<T> = { [K in keyof Required<T>]: z.ZodType }

const text = z.string().optional()
const flag = z.boolean().optional()
// Durations are nanoseconds and pass 2^53 after 104 days, which z.int() refuses.
const integer = z.number().refine(Number.isInteger, 'must be a whole number').optional()
const texts = z.array(z.string()).optional()
const labels = z.record(z.string(), z.string()).optional()
const storage = z.enum(['file', 'memory']).optional()

const placement = z.strictObject({ cluster: text, tags: texts }).optional()
const subjectTransform = z.strictObject({ src: z.string(), dest: z.string() })
const republish = z.strictObject({ src: z.string(), dest: z.string(), headers_only: flag }).optional()
const source = z.strictObject({
  name: z.string(),
  opt_start_seq: integer,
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
  max_msgs: integer,
  max_bytes: integer,
  max_age: integer,
  max_msgs_per_subject: integer,
  max_msg_size: integer,
  max_consumers: integer,
  num_replicas: integer,
  duplicate_window: integer,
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
  subject_delete_marker_ttl: integer,
  persist_mode: z.enum(['default', 'async']).optional(),
  allow_batch_publish: flag,
  compression: z.enum(['none', 's2']).optional(),
  first_seq: integer,
  placement,
  mirror: source.optional(),
  sources: z.array(source).optional(),
  republish,
  subject_transform: subjectTransform.optional(),
  consumer_limits: z.strictObject({ inactive_threshold: integer, max_ack_pending: integer }).optional(),
  metadata: labels,
} satisfies FieldsOf<StreamCreateRequest>)

export const consumerConfigSchema: z.ZodType<ConsumerCreateRequest> = z.strictObject({
  name: text,
  durable_name: text,
  ephemeral: flag,
  description: text,
  deliver_policy: z.enum(['all', 'last', 'new', 'by_start_sequence', 'by_start_time', 'last_per_subject']).optional(),
  opt_start_seq: integer,
  opt_start_time: text,
  ack_policy: z.enum(['none', 'all', 'explicit']).optional(),
  ack_wait: integer,
  max_deliver: integer,
  backoff: z.array(z.number()).optional(),
  filter_subject: text,
  filter_subjects: texts,
  replay_policy: z.enum(['instant', 'original']).optional(),
  rate_limit_bps: integer,
  sample_freq: text,
  max_waiting: integer,
  max_ack_pending: integer,
  headers_only: flag,
  max_batch: integer,
  max_expires: integer,
  max_bytes: integer,
  inactive_threshold: integer,
  num_replicas: integer,
  memory_storage: flag,
  metadata: labels,
  deliver_subject: text,
  deliver_group: text,
  flow_control: flag,
  idle_heartbeat: integer,
  priority_policy: z.enum(['none', 'overflow', 'pinned_client', 'prioritized']).optional(),
  priority_groups: texts,
  priority_timeout: integer,
} satisfies FieldsOf<ConsumerCreateRequest>)

export const kvBucketSchema: z.ZodType<KVBucketConfig> = z.strictObject({
  bucket: z.string(),
  description: text,
  max_value_size: integer,
  history: integer,
  ttl: integer,
  max_bytes: integer,
  storage,
  num_replicas: integer,
  placement,
  compression: flag,
  metadata: labels,
  mirror: source.optional(),
  sources: z.array(source).optional(),
  republish,
  limit_marker_ttl: integer,
} satisfies FieldsOf<KVBucketConfig>)

export const objectBucketSchema: z.ZodType<ObjectBucketConfig> = z.strictObject({
  bucket: z.string(),
  description: text,
  max_bytes: integer,
  ttl: integer,
  storage,
  num_replicas: integer,
  placement,
  metadata: labels,
} satisfies FieldsOf<ObjectBucketConfig>)
