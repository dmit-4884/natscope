import { getPublishHistory, type PublishHistoryEntry } from '@/api/publishHistory'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'

export type { PublishHistoryEntry }

interface PublishHistoryOptions {
  stream?: string
  pageSize?: number
}

export function usePublishHistory(
  connectionId: string | null | undefined,
  { stream, pageSize }: PublishHistoryOptions = {},
) {
  return useConnectionQuery({
    key: ['publishHistory', stream ?? null],
    connectionId: connectionId ?? null,
    fetcher: (signal) => getPublishHistory(connectionId!, stream, signal, pageSize),
  })
}
