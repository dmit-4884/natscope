import type { QueryClient } from '@tanstack/react-query'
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

/** Call it when the objects of a bucket are others than shown: the list, and the counts in the header and the sidebar. */
export function rereadObjects(queryClient: QueryClient, connectionId: Id, bucket: Id): void {
  for (const queryKey of [objectKeys.list(connectionId, bucket), objectKeys.bucket(connectionId, bucket), objectKeys.buckets(connectionId)]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}
