import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { NS_PER_MS } from '@/utils/duration'
import * as api from '@/api/management'
import { isBucketNotFound } from '@/api/errors'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import type { KVEntry } from '@/types/management'
import { kvKeys } from './kvKeys'

/** The clocks of the browser and of NATS differ, and NATS takes its time to remove what expired. */
const EXPIRED_RECHECK_MS = 5_000
/** A timer of a browser does not run for longer than 24 days. */
const LONGEST_WAIT_MS = 3_600_000

/** When to look whether a key with a TTL is gone. NATS tells nobody, unless the bucket has a key TTL marker. */
export function recheckExpiry(entry: KVEntry | undefined, error: unknown, bucketTtl: number | undefined): number | false {
  const ttl = Math.min(entry?.ttl ?? Infinity, bucketTtl || Infinity)
  if (!entry || error || ttl === Infinity) return false
  const left = entry.created + ttl / NS_PER_MS - Date.now()
  return Math.min(LONGEST_WAIT_MS, left > 0 ? left + 500 : EXPIRED_RECHECK_MS)
}

/** `bucketTtl` is how long the bucket keeps any key, in nanoseconds. */
export function useKVKey(connectionId: string | undefined, bucket: string | undefined, key: string | undefined, bucketTtl?: number) {
  const queryClient = useQueryClient()
  return useConnectionQuery({
    key: ['kv', 'key', bucket, key],
    connectionId,
    enabled: !!bucket && !!key,
    refetchInterval: (entry: KVEntry | undefined, error) => recheckExpiry(entry, error, bucketTtl),
    fetcher: async (signal) => {
      try {
        return await api.getKVKey(connectionId!, bucket!, key!, signal)
      } catch (error) {
        // The page asks this one whether the bucket is there.
        if (isBucketNotFound(error)) void queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
        throw error
      }
    },
  })
}

/** Reads a key as it is now, for an action on a value the page may not show or show an older one of. */
export function useReadKVKey(connectionId: string | undefined, bucket: string | undefined) {
  const queryClient = useQueryClient()
  return useCallback(
    (key: string) =>
      queryClient.fetchQuery({
        queryKey: kvKeys.key(connectionId, bucket, key),
        queryFn: ({ signal }) => api.getKVKey(connectionId!, bucket!, key, signal),
        staleTime: 0,
        retry: false,
      }),
    [queryClient, connectionId, bucket],
  )
}

/** Pass a key only while its revisions are on the screen: the server reads them one by one. */
export function useKVKeyHistory(connectionId: string | undefined, bucket: string | undefined, key: string | undefined) {
  return useConnectionQuery({
    key: ['kv', 'history', bucket, key],
    connectionId,
    enabled: !!bucket && !!key,
    fetcher: (signal) => api.getKVKeyHistory(connectionId!, bucket!, key!, signal),
  })
}
