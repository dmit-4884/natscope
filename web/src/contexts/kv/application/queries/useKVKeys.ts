import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import * as api from '@/api/management'
import { isBucketNotFound } from '@/api/errors'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import type { KVKeyList, KVKeysQuery } from '@/types/management'
import { changeList, type KeyChange } from '../../domain/keyList'
import { kvKeys } from './kvKeys'

/** Null reads nothing: the search is no query yet. */
export function useKVKeys(connectionId: string | undefined, bucket: string | undefined, query: KVKeysQuery | null) {
  const queryClient = useQueryClient()
  return useConnectionQuery({
    key: ['kv', 'keys', bucket, query],
    connectionId,
    enabled: !!bucket && query !== null,
    fetcher: async (signal) => {
      try {
        return await api.listKVKeys(connectionId!, bucket!, query!, signal)
      } catch (error) {
        // The page asks this one whether the bucket is there.
        if (isBucketNotFound(error)) void queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
        throw error
      }
    },
    keepPreviousWhen: (previous) => previous[2] === bucket,
  })
}

/**
 * Puts changes of keys into the lists on the screen, as reading a large bucket again takes its time. Returns false when some
 * list needs it: a change past its end leaves open how many keys match.
 */
export function changeKeyLists(queryClient: QueryClient, connectionId: string, bucket: string, changes: KeyChange[]): boolean {
  let isExact = true
  for (const [key, list] of queryClient.getQueriesData<KVKeyList>({ queryKey: kvKeys.lists(connectionId, bucket) })) {
    if (!list) continue
    const changed = changeList(list, key[key.length - 1] as KVKeysQuery, changes)
    isExact &&= changed.isExact
    if (changed.list !== list) queryClient.setQueryData(key, changed.list)
  }
  return isExact
}
