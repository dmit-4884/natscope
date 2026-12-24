import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import * as api from '@/api/management'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import { kvKeys } from './kvKeys'

export function useKVBuckets(connectionId: string | undefined) {
  return useConnectionQuery({
    key: ['kv', 'buckets'],
    connectionId: connectionId ?? null,
    fetcher: (signal) => api.listKVBuckets(connectionId!, signal),
  })
}

export function useKVKeys(connectionId: string | undefined, bucket: string | undefined, filter = '', enabled = true) {
  return useConnectionQuery({
    key: ['kv', 'keys', bucket, filter],
    connectionId: connectionId ?? null,
    enabled: !!bucket && enabled,
    fetcher: (signal) => api.listKVKeys(connectionId!, bucket!, filter, signal),
    keepPreviousWhen: (previous) => previous[2] === bucket,
  })
}

export function useKVKey(
  connectionId: string | undefined,
  bucket: string | undefined,
  key: string | undefined,
) {
  return useConnectionQuery({
    key: ['kv', 'key', bucket, key],
    connectionId: connectionId ?? null,
    enabled: !!bucket && !!key,
    fetcher: (signal) => api.getKVKey(connectionId!, bucket!, key!, signal),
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

// Pass key only while the history view is open: the server reads the revisions one by one.
export function useKVKeyHistory(
  connectionId: string | undefined,
  bucket: string | undefined,
  key: string | undefined,
) {
  return useConnectionQuery({
    key: ['kv', 'history', bucket, key],
    connectionId: connectionId ?? null,
    enabled: !!bucket && !!key,
    fetcher: (signal) => api.getKVKeyHistory(connectionId!, bucket!, key!, signal),
  })
}
