import type { QueryClient } from '@tanstack/react-query'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'

type Name = string | undefined

/** The prefix is that of useConnectionQuery, so that an invalidation finds what the query hooks wrote. */
const scoped = <Rest extends readonly unknown[]>(connectionId: string | null, ...rest: Rest) =>
  [CONNECTION_QUERY_PREFIX, connectionId, 'objects', ...rest] as const

export const objectKeys = {
  buckets: (connectionId: string | null) => scoped(connectionId, 'buckets'),
  bucket: (connectionId: string | null, bucket: Name) => scoped(connectionId, 'bucket', bucket),
  list: (connectionId: string | null, bucket: Name) => scoped(connectionId, 'list', bucket),
  /** The content of every version of an object. */
  object: (connectionId: string | null, bucket: Name, name: Name) => scoped(connectionId, 'object', bucket, name),
}

/** Call it when the objects of a bucket are others than shown: the list, and the counts in the header and the sidebar. */
export function rereadObjects(queryClient: QueryClient, connectionId: string | null, bucket: Name): void {
  for (const queryKey of [objectKeys.list(connectionId, bucket), objectKeys.bucket(connectionId, bucket), objectKeys.buckets(connectionId)]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}
