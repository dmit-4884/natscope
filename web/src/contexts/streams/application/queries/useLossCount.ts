import { countOverLimits, countPurge } from '@/api/management'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'
import type { StreamPurgeRequest } from '@/types/management'
import type { StreamConfigPatch } from '@/types/nats'
import { stableJson } from '@/utils/stableJson'

// The count is about this moment, so a question that opens again counts again.
const FRESH = { staleTime: 0, gcTime: 0, retry: false } as const

/** How many messages a purge would remove; null while the options are not complete. */
export function usePurgeCount(connectionId: string | null, streamName: string, options: StreamPurgeRequest | null) {
  return useConnectionQuery({
    key: ['purge-count', streamName, stableJson(options)],
    connectionId,
    fetcher: (signal) => countPurge(connectionId!, streamName, options!, signal),
    enabled: options !== null,
    ...FRESH,
  })
}

const REMOVING_SETTINGS = ['max_msgs', 'max_bytes', 'max_age', 'max_msgs_per_subject', 'discard', 'retention'] as const

export function mayRemoveMessages(patch: StreamConfigPatch): boolean {
  return REMOVING_SETTINGS.some((key) => key in patch)
}

/** How many stored messages the server removes once `patch` is saved. */
export function useOverLimits(connectionId: string | null, streamName: string, patch: StreamConfigPatch) {
  return useConnectionQuery({
    key: ['over-limits', streamName, stableJson(patch)],
    connectionId,
    fetcher: (signal) => countOverLimits(connectionId!, streamName, patch, signal),
    enabled: mayRemoveMessages(patch),
    ...FRESH,
  })
}
