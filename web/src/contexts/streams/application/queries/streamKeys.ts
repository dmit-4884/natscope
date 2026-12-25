import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'

/**
 * Stream query keys. Must match useConnectionQuery's shape
 * [CONNECTION_QUERY_PREFIX, connectionId, ...userKey] so invalidations hit the
 * entries written by the query hooks.
 */
export const streamKeys = {
  list: (connectionId: string | null) =>
    [CONNECTION_QUERY_PREFIX, connectionId, 'streams'] as const,
  // Nested under list() so every stream-list invalidation refreshes the names too.
  names: (connectionId: string | null) =>
    [CONNECTION_QUERY_PREFIX, connectionId, 'streams', 'names'] as const,
  relations: (connectionId: string | null) =>
    [CONNECTION_QUERY_PREFIX, connectionId, 'streams', 'relations'] as const,
  detail: (connectionId: string | null, name: string | undefined) =>
    [CONNECTION_QUERY_PREFIX, connectionId, 'stream', name] as const,
  consumers: (connectionId: string | null, name: string | undefined) =>
    [CONNECTION_QUERY_PREFIX, connectionId, 'consumers', name] as const,
  // Prefix key matching every paged/filtered messages query for a stream.
  messages: (connectionId: string | null, name: string | null) =>
    [CONNECTION_QUERY_PREFIX, connectionId, 'messages', name] as const,
}
