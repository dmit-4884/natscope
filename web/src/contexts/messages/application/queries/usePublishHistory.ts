import { getPublishHistory, type PublishHistoryEntry } from '@/api/publishHistory'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'

export type { PublishHistoryEntry }

interface PublishHistoryOptions {
  stream?: string
  /** Every entry there is, instead of the newest ones. */
  all: boolean
}

export function usePublishHistory(
  connectionId: string | null,
  { stream, all }: PublishHistoryOptions,
) {
  return useConnectionQuery({
    key: ['publishHistory', stream ?? null, all],
    // The entries on screen stay while the older ones come.
    keepPreviousWhen: ([, previousStream]) => previousStream === (stream ?? null),
    connectionId,
    fetcher: (signal) => getPublishHistory(connectionId!, { stream, all }, signal),
  })
}
