import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'

type Id = string | undefined

/** The prefix is that of useConnectionQuery, so that an invalidation finds what the query hooks wrote. */
const scoped = <Rest extends readonly unknown[]>(connectionId: Id, ...rest: Rest) =>
  [CONNECTION_QUERY_PREFIX, connectionId ?? null, 'objects', ...rest] as const

export const objectKeys = {
  buckets: (connectionId: Id) => scoped(connectionId, 'buckets'),
  bucket: (connectionId: Id, bucket: Id) => scoped(connectionId, 'bucket', bucket),
  list: (connectionId: Id, bucket: Id) => scoped(connectionId, 'list', bucket),
  /** The content of every version of an object. */
  object: (connectionId: Id, bucket: Id, name: Id) => scoped(connectionId, 'object', bucket, name),
}
