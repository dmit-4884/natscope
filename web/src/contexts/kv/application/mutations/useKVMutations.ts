import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from '@/utils/toast'
import * as api from '@/api/management'
import { describeUpdateFailure } from '@/api/configChanged'
import { describeFailure, getErrorReason } from '@/api/errors'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import type { KVBucketConfig, KVBucketUpdate } from '@/types/management'
import { kvKeys } from '../queries/kvKeys'

/**
 * KV buckets live in three caches: kv.buckets (list), kv.bucket (metadata),
 * and streams (sidebar filters KV_*). A mutation must invalidate all three or
 * the UI lies until Refresh.
 */
function invalidateAllKVViews(queryClient: QueryClient, connectionId: string | undefined, bucket?: string) {
  queryClient.invalidateQueries({ queryKey: kvKeys.buckets(connectionId) })
  if (bucket) {
    queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
  }
  // Sidebar KV list derives from the streams query — also refresh.
  queryClient.invalidateQueries({
    queryKey: [CONNECTION_QUERY_PREFIX, connectionId ?? null, 'streams'],
  })
}

export function useCreateKVBucket(connectionId: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (config: KVBucketConfig) => {
      if (!connectionId) throw new Error('No connection')
      return api.createKVBucket(connectionId, config)
    },
    onSuccess: (bucket) => {
      toast.success(`KV bucket "${bucket.bucket}" created`)
      invalidateAllKVViews(queryClient, connectionId, bucket.bucket)
    },
    onError: (error: Error) => {
      toast.error(describeFailure('create KV bucket', error))
    },
  })
}

export function useUpdateKVBucket(connectionId: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ bucket, changes, expectedInfo }: { bucket: string; changes: KVBucketUpdate; expectedInfo: string }) => {
      if (!connectionId) throw new Error('No connection')
      return api.updateKVBucket(connectionId, bucket, changes, expectedInfo)
    },
    onSuccess: (bucket) => {
      toast.success(`KV bucket "${bucket.bucket}" updated`)
      invalidateAllKVViews(queryClient, connectionId, bucket.bucket)
    },
    onError: (error: Error) => {
      toast.error(describeUpdateFailure('KV bucket', error))
      queryClient.invalidateQueries({ queryKey: kvKeys.buckets(connectionId) })
    },
  })
}

export function usePurgeKVBucket(connectionId: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (bucket: string) => {
      if (!connectionId) throw new Error('No connection')
      return api.purgeKVBucket(connectionId, bucket)
    },
    onSuccess: (_, bucket) => {
      toast.success(`KV bucket "${bucket}" cleared`)
      queryClient.removeQueries({ queryKey: kvKeys.keyAll(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.keys(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.historyAll(connectionId, bucket) })
      invalidateAllKVViews(queryClient, connectionId, bucket)
    },
    onError: (error: Error) => {
      toast.error(describeFailure('clear KV bucket', error))
    },
  })
}

export function useDeleteKVBucket(connectionId: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (bucket: string) => {
      if (!connectionId) throw new Error('No connection')
      return api.deleteKVBucket(connectionId, bucket)
    },
    onSuccess: (_, bucket) => {
      toast.success(`KV bucket "${bucket}" deleted`)
      queryClient.removeQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
      queryClient.removeQueries({ queryKey: kvKeys.keys(connectionId, bucket) })
      invalidateAllKVViews(queryClient, connectionId)
    },
    onError: (error: Error) => {
      toast.error(describeFailure('delete KV bucket', error))
    },
  })
}

export function usePutKVKey(connectionId: string | undefined, bucket: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      key,
      value,
      expectedRevision,
      ttl,
      createOnly,
    }: {
      key: string
      value: string | Uint8Array | api.KVProtoValue
      expectedRevision?: number
      ttl?: number
      createOnly?: boolean
    }) => {
      if (!connectionId || !bucket) throw new Error('No connection or bucket')
      return api.putKVKey(connectionId, bucket, key, value, expectedRevision, ttl, createOnly)
    },
    onSuccess: (result, { key }) => {
      toast.success(`Key "${key}" saved (revision ${result.revision})`)
      queryClient.invalidateQueries({ queryKey: kvKeys.keys(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
      queryClient.invalidateQueries({ queryKey: kvKeys.history(connectionId, bucket, key) })
      queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
      // Header "{n} keys | {bytes}" reads from the bucket list — refresh too.
      queryClient.invalidateQueries({ queryKey: kvKeys.buckets(connectionId) })
    },
    onError: (error: Error, { key }) => {
      toast.error(describeFailure('save key', error))
      // A refused write usually means the value moved on; load it so the user can see and rebase on it.
      queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
    },
  })
}

/** The key has another revision than the one the user has seen; the page asks again with the new value. */
export function isKeyChanged(error: unknown): boolean {
  return getErrorReason(error) === 'NATS_KEY_CHANGED'
}

export function useDeleteKVKey(connectionId: string | undefined, bucket: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ key, revision }: { key: string; revision: number }) => {
      if (!connectionId || !bucket) throw new Error('No connection or bucket')
      return api.deleteKVKey(connectionId, bucket, key, revision)
    },
    onSuccess: (_, { key }) => {
      toast.success(`Key "${key}" deleted`)
      queryClient.removeQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
      queryClient.invalidateQueries({ queryKey: kvKeys.keys(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.history(connectionId, bucket, key) })
      queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.buckets(connectionId) })
    },
    onError: (error: Error, { key }) => {
      if (!isKeyChanged(error)) toast.error(describeFailure('delete key', error))
      queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
    },
  })
}

export function usePurgeKVKey(connectionId: string | undefined, bucket: string | undefined) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ key, revision }: { key: string; revision: number }) => {
      if (!connectionId || !bucket) throw new Error('No connection or bucket')
      return api.purgeKVKey(connectionId, bucket, key, revision)
    },
    onSuccess: (_, { key }) => {
      toast.success(`Key "${key}" purged`)
      queryClient.removeQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
      queryClient.invalidateQueries({ queryKey: kvKeys.keys(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.history(connectionId, bucket, key) })
      queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.buckets(connectionId) })
    },
    onError: (error: Error, { key }) => {
      if (!isKeyChanged(error)) toast.error(describeFailure('purge key', error))
      queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
    },
  })
}
