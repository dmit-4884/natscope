import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import type { KVKeysQuery } from '@/types/management'

type Name = string | undefined

/** The prefix is that of useConnectionQuery, so that an invalidation finds what the query hooks wrote. */
const scoped = <Rest extends readonly unknown[]>(connectionId: string | null, ...rest: Rest) =>
  [CONNECTION_QUERY_PREFIX, connectionId, 'kv', ...rest] as const

export const kvKeys = {
  buckets: (connectionId: string | null) => scoped(connectionId, 'buckets'),
  bucket: (connectionId: string | null, bucket: Name) => scoped(connectionId, 'bucket', bucket),
  /** Every listing of the keys of a bucket. */
  lists: (connectionId: string | null, bucket: Name) => scoped(connectionId, 'keys', bucket),
  list: (connectionId: string | null, bucket: Name, query: KVKeysQuery) => scoped(connectionId, 'keys', bucket, query),
  /** Every key of a bucket. */
  entries: (connectionId: string | null, bucket: Name) => scoped(connectionId, 'key', bucket),
  key: (connectionId: string | null, bucket: Name, key: Name) => scoped(connectionId, 'key', bucket, key),
  /** The revisions of every key of a bucket. */
  histories: (connectionId: string | null, bucket: Name) => scoped(connectionId, 'history', bucket),
  history: (connectionId: string | null, bucket: Name, key: Name) => scoped(connectionId, 'history', bucket, key),
}
