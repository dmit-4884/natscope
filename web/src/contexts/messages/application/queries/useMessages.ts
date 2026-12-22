import { getMessages } from '@/api/messages'
import type { GetMessagesParams } from '@/api/messages'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'

const LIMIT_INDEX = 4

export function useMessages(
  streamName: string | null,
  params: Omit<GetMessagesParams, 'connection_id'> & { connection_id: string | null },
  options?: { enabled?: boolean }
) {
  const key = [
    'messages',
    streamName,
    params.start_seq ?? null,
    params.start_time ?? null,
    params.limit ?? null,
    params.subject_filter ?? null,
    params.direction ?? null,
    params.max_payload_bytes ?? null,
  ]
  return useConnectionQuery({
    key,
    keepPreviousWhen: (previous) =>
      previous.length === key.length && key.every((part, i) => i === LIMIT_INDEX || previous[i] === part),
    connectionId: params.connection_id,
    enabled: !!streamName && (options?.enabled ?? true),
    fetcher: (signal) =>
      getMessages(
        streamName!,
        {
          ...params,
          connection_id: params.connection_id!,
        },
        signal,
      ),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // Reopening a page shows the cached one, unless a purge, a deletion or a new mapping has invalidated it meanwhile.
    refetchOnMount: (query) => query.state.isInvalidated,
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: false,
  })
}
