import { z } from 'zod'
import { bucketFields, bucketNameError } from '@/components/common/forms/bucketFields'
import type { FormSection } from '@/components/common/forms/ConfigForm'
import { republishSchema, sourceSchema } from '@/components/common/forms/configSchemas'
import { forbiddenChanges, ONLY_AT_CREATION, schemaOf, type FieldIssue, type FieldSet } from '@/components/common/forms/fields'
import { INT32_MAX } from '@/utils/numbers'
import type { KVBucketConfig } from '@/types/management'

export const KV_SECTIONS = {
  basic: { label: 'Basic Configuration', layout: 'column' },
  limits: { label: 'Limits', layout: 'grid' },
  storage: { label: 'Storage Options', layout: 'grid' },
  placement: { label: 'Placement' },
  mirror: { label: 'Mirror' },
  sources: { label: 'Sources' },
  republish: { label: 'Republish' },
  metadata: { label: 'Metadata' },
} satisfies Record<string, FormSection>

const { placement, metadata, storage, num_replicas, compression, max_bytes, ttl, ...basic } = bucketFields<KVBucketConfig>('my-kv-bucket')

export const KV_FIELDS: FieldSet<KVBucketConfig> = {
  ...basic,
  history: {
    label: 'History (revisions per key)', kind: 'number', section: 'basic', min: 1, max: 64, fallback: 1,
    help: 'From 1 to 64. With 1, a deleted or overwritten value cannot be brought back.', refusal: /history|per.?subject/i,
  },
  max_value_size: {
    label: 'Max Value Size', kind: 'bytes', section: 'limits', min: 1, max: INT32_MAX, unlimited: true, help: '-1 for no limit.',
    refusal: /max.?(message|msg|value).?size/i,
  },
  max_bytes,
  ttl,
  limit_marker_ttl: {
    label: 'Key TTL marker', kind: 'duration', section: 'limits', min: 1_000_000_000, requires: 'messageTtl',
    help: 'Lets single keys carry a TTL and keeps a marker this long after one expires, 1s or more. 0 for off; it cannot be turned off later. Requires NATS 2.11+.',
    refusal: /delete marker|message TTL/i,
  },
  storage,
  num_replicas,
  compression,
  placement,
  mirror: {
    label: 'Mirror', kind: 'source', section: 'mirror', help: 'An exact copy of one other KV bucket. Cannot be changed later.',
    schema: sourceSchema, locked: ONLY_AT_CREATION, refusal: /mirror/i,
  },
  sources: {
    label: 'Sources', kind: 'sources', section: 'sources', help: 'Collects the keys of other KV buckets.',
    schema: z.array(sourceSchema), locked: ONLY_AT_CREATION, refusal: /source|detected cycle/i,
  },
  republish: {
    label: 'Republish', kind: 'republish', section: 'republish', help: 'Publishes every change of the bucket again on another subject.',
    schema: republishSchema, locked: ONLY_AT_CREATION, refusal: /republish/i,
  },
  metadata,
}

export const kvBucketSchema = schemaOf(KV_FIELDS, 'bucket')

/** What NATS would refuse. `stored` is the bucket that is edited. */
export function kvBucketIssues(config: KVBucketConfig, stored: KVBucketConfig | null): FieldIssue<KVBucketConfig>[] {
  const issues: FieldIssue<KVBucketConfig>[] = stored ? forbiddenChanges(KV_FIELDS, stored, config) : []
  const name = config.bucket.trim()
  const nameError = bucketNameError(name)
  if (!name) issues.push({ field: 'bucket', message: 'Enter a bucket name.', missing: true })
  else if (nameError) issues.push({ field: 'bucket', message: nameError })
  if (stored?.limit_marker_ttl && !config.limit_marker_ttl) {
    issues.push({ field: 'limit_marker_ttl', message: "Per-key TTL can't be turned off once the bucket allows it." })
  }
  return issues
}
