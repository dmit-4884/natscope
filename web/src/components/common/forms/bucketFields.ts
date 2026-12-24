import type { StreamPlacement } from '@/types/nats'
import { INT64_MAX, type Int } from '@/utils/numbers'
import { placementSchema } from './configSchemas'
import { ONLY_AT_CREATION, type FieldDef } from './fields'

/** The settings KV buckets and object stores have in common. */
interface BucketSettings {
  bucket: string
  description?: string
  max_bytes?: Int
  ttl?: number
  storage?: 'file' | 'memory'
  num_replicas?: number
  compression?: boolean
  placement?: StreamPlacement
  metadata?: Record<string, string>
}

const MIN_TTL_NS = 100_000_000

export function bucketFields<T extends BucketSettings>(placeholder: string): { [Key in keyof Required<BucketSettings>]: FieldDef<T> } {
  return {
    bucket: {
      label: 'Bucket Name', kind: 'text', section: 'basic', placeholder, help: 'Letters without accents, digits, - and _.',
      locked: ONLY_AT_CREATION, refusal: /bucket name|stream name/i,
    },
    description: { label: 'Description', kind: 'text', section: 'basic', placeholder: 'Optional description', refusal: /description/i },
    max_bytes: {
      label: 'Max Bytes', kind: 'bytes', section: 'limits', min: 1, max: INT64_MAX, unlimited: true, help: '-1 for no limit.',
      refusal: /max.?bytes|storage resources|memory resources/i,
    },
    ttl: { label: 'TTL', kind: 'duration', section: 'limits', min: MIN_TTL_NS, help: 'Like 7d, 12h or 30m. 0 for no expiry.', refusal: /max age/i },
    storage: {
      label: 'Storage Type', kind: 'choice', section: 'storage', help: 'File survives a restart of the server, Memory does not.',
      options: [{ value: 'file', label: 'File' }, { value: 'memory', label: 'Memory' }],
      locked: ONLY_AT_CREATION, refusal: /storage type/i,
    },
    num_replicas: {
      label: 'Replicas', kind: 'number', section: 'storage', min: 1, max: 5, fallback: 1, help: 'Copies in the cluster. A single server keeps one.',
      refusal: /replica/i,
    },
    compression: { label: 'Compression', kind: 'flag', section: 'storage', help: 'S2 takes less space for a little CPU time.', refusal: /compression/i },
    placement: {
      label: 'Placement', kind: 'placement', section: 'placement', help: 'Keeps the bucket on one cluster or on servers with these tags.',
      schema: placementSchema, locked: ONLY_AT_CREATION, refusal: /placement|no suitable peers/i,
    },
    metadata: { label: 'Metadata', kind: 'labels', section: 'metadata', help: 'Your own keys and values, attached to the bucket.', refusal: /metadata/i },
  }
}

const BUCKET_NAME = /^[a-zA-Z0-9_-]+$/

/** What keeps a name from being that of a bucket, or null; NATS clients take no other. */
export function bucketNameError(name: string): string | null {
  return name === '' || BUCKET_NAME.test(name) ? null : 'Use letters without accents, digits, - and _ only.'
}
