import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { toast } from '@/utils/toast'
import * as api from '@/api/management'
import { describeUpdateFailure } from '@/api/configChanged'
import { describeFailure, getErrorReason } from '@/api/errors'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import type { KVBucketConfig, KVBucketUpdate } from '@/types/management'
import { keyChanged } from '../keyChanged'
import { kvKeys } from '../queries/kvKeys'

/** The buckets are in the overview, on their own page and, as streams, in the sidebar. */
function invalidateAllKVViews(queryClient: QueryClient, connectionId: string | undefined, bucket?: string) {
  queryClient.invalidateQueries({ queryKey: kvKeys.buckets(connectionId) })
  if (bucket) {
    queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
  }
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
    onError: (error: Error, { bucket }) => {
      toast.error(describeUpdateFailure('KV bucket', error))
      queryClient.invalidateQueries({ queryKey: kvKeys.buckets(connectionId) })
      queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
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
      queryClient.removeQueries({ queryKey: kvKeys.entries(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.lists(connectionId, bucket) })
      queryClient.invalidateQueries({ queryKey: kvKeys.histories(connectionId, bucket) })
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
      queryClient.removeQueries({ queryKey: kvKeys.bucket(connectionId, bucket), type: 'inactive' })
      queryClient.removeQueries({ queryKey: kvKeys.lists(connectionId, bucket) })
      invalidateAllKVViews(queryClient, connectionId)
    },
    onError: (error: Error) => {
      toast.error(describeFailure('delete KV bucket', error))
    },
  })
}

/** The key has another revision than the one the user has seen; the page asks again with the new value. */
export function isKeyChanged(error: unknown): boolean {
  return getErrorReason(error) === 'NATS_KEY_CHANGED'
}

function useRemoveKVKey(
  connectionId: string | undefined,
  bucket: string | undefined,
  { remove, operation, verb, done }: { remove: typeof api.deleteKVKey; operation: 'delete' | 'purge'; verb: string; done: string },
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ key, revision }: { key: string; revision: number }) => {
      if (!connectionId || !bucket) throw new Error('No connection or bucket')
      return remove(connectionId, bucket, key, revision)
    },
    onSuccess: (_, { key }) => {
      toast.success(`Key "${key}" ${done}`)
      queryClient.resetQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
      keyChanged(queryClient, connectionId!, bucket!, { key, operation })
    },
    onError: (error: Error, { key }) => {
      if (!isKeyChanged(error)) toast.error(describeFailure(`${verb} key`, error))
      queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
    },
  })
}

export function useDeleteKVKey(connectionId: string | undefined, bucket: string | undefined) {
  return useRemoveKVKey(connectionId, bucket, { remove: api.deleteKVKey, operation: 'delete', verb: 'delete', done: 'deleted' })
}

export function usePurgeKVKey(connectionId: string | undefined, bucket: string | undefined) {
  return useRemoveKVKey(connectionId, bucket, { remove: api.purgeKVKey, operation: 'purge', verb: 'purge', done: 'purged' })
}
