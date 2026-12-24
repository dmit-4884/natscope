import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import type { KVKeysQuery } from '@/types/management'

type Id = string | undefined

/** The prefix is that of useConnectionQuery, so that an invalidation finds what the query hooks wrote. */
const scoped = <Rest extends readonly unknown[]>(connectionId: Id, ...rest: Rest) =>
  [CONNECTION_QUERY_PREFIX, connectionId ?? null, 'kv', ...rest] as const

export const kvKeys = {
  buckets: (connectionId: Id) => scoped(connectionId, 'buckets'),
  bucket: (connectionId: Id, bucket: Id) => scoped(connectionId, 'bucket', bucket),
  /** Every listing of the keys of a bucket. */
  lists: (connectionId: Id, bucket: Id) => scoped(connectionId, 'keys', bucket),
  list: (connectionId: Id, bucket: Id, query: KVKeysQuery) => scoped(connectionId, 'keys', bucket, query),
  /** Every key of a bucket. */
  entries: (connectionId: Id, bucket: Id) => scoped(connectionId, 'key', bucket),
  key: (connectionId: Id, bucket: Id, key: Id) => scoped(connectionId, 'key', bucket, key),
  /** The revisions of every key of a bucket. */
  histories: (connectionId: Id, bucket: Id) => scoped(connectionId, 'history', bucket),
  history: (connectionId: Id, bucket: Id, key: Id) => scoped(connectionId, 'history', bucket, key),
}
