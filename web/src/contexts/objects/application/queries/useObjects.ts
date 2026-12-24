import { useQueryClient } from '@tanstack/react-query'
import * as api from '@/api/management'
import { isBucketNotFound } from '@/api/errors'
import { checkObject } from '@/api/objectTransfer'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import type { ObjectInfo } from '@/types/management'
import { objectKeys } from './objectKeys'

export function useObjectBuckets(connectionId: string | undefined) {
  return useConnectionQuery({
    key: ['objects', 'buckets'],
    connectionId,
    fetcher: (signal) => api.listObjectBuckets(connectionId!, signal),
    refetchOnWindowFocus: 'always',
  })
}

export function useObjectBucket(connectionId: string | undefined, bucket: string | undefined) {
  return useConnectionQuery({
    key: ['objects', 'bucket', bucket],
    connectionId,
    enabled: !!bucket,
    fetcher: (signal) => api.getObjectBucket(connectionId!, bucket!, signal),
  })
}

export function useObjects(connectionId: string | undefined, bucket: string | undefined) {
  const queryClient = useQueryClient()
  return useConnectionQuery({
    key: ['objects', 'list', bucket],
    connectionId,
    enabled: !!bucket,
    fetcher: async (signal) => {
      try {
        return await api.listObjects(connectionId!, bucket!, signal)
      } catch (error) {
        // The page asks this one whether the bucket is there.
        if (isBucketNotFound(error)) void queryClient.invalidateQueries({ queryKey: objectKeys.bucket(connectionId, bucket) })
        throw error
      }
    },
  })
}

/** The content of one version of an object, as base64; null reads nothing. */
export function useObjectContent(connectionId: string, bucket: string, object: ObjectInfo | null) {
  const queryClient = useQueryClient()
  return useConnectionQuery({
    key: ['objects', 'object', bucket, object?.name, object?.nuid],
    connectionId,
    enabled: object !== null,
    fetcher: async (signal) => {
      const { name, nuid } = object!
      // NATS would keep silent about a missing part until the read times out.
      const state = await checkObject({ connectionId, bucket, name }, nuid, signal)
      if (state !== 'ready') {
        void queryClient.invalidateQueries({ queryKey: objectKeys.list(connectionId, bucket) })
        throw new Error(state === 'gone' ? 'The object was deleted' : 'The object was replaced')
      }
      return (await api.getObject(connectionId, bucket, name, signal)).data
    },
  })
}
