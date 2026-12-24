import * as api from '@/api/management'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'

export function useKVBuckets(connectionId: string | undefined) {
  return useConnectionQuery({
    key: ['kv', 'buckets'],
    connectionId,
    fetcher: (signal) => api.listKVBuckets(connectionId!, signal),
  })
}

export function useKVBucket(connectionId: string | undefined, bucket: string | undefined) {
  return useConnectionQuery({
    key: ['kv', 'bucket', bucket],
    connectionId,
    enabled: !!bucket,
    fetcher: (signal) => api.getKVBucket(connectionId!, bucket!, signal),
  })
}
