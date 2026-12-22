import type { QueryClient } from '@tanstack/react-query'
import { CONNECTION_QUERY_PREFIX } from './useConnectionQuery'

/** Marks messages and KV values as old. The server decodes them by the subject mappings and schemas, so call this when either changes. */
export function invalidateDecodedValues(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({
    predicate: ({ queryKey: [prefix, , kind, part] }) =>
      prefix === CONNECTION_QUERY_PREFIX &&
      (kind === 'messages' || (kind === 'kv' && (part === 'key' || part === 'history'))),
  })
}
