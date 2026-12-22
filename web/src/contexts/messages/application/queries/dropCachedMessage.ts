import type { QueryClient } from '@tanstack/react-query'
import type { MessagesResponse } from '@/api/messages'
import { streamKeys } from '@/contexts/streams'

function isPage(data: unknown): data is MessagesResponse {
  return typeof data === 'object' && data !== null && Array.isArray((data as Partial<MessagesResponse>).messages)
}

/**
 * Takes a deleted message out of the cached pages of its stream. The page on screen stays as it is otherwise, with the
 * time it was read, and every cached page counts as old, so it is read again when it is opened next.
 */
export function dropCachedMessage(queryClient: QueryClient, connectionId: string, streamName: string, sequence: number): void {
  const queryKey = streamKeys.messages(connectionId, streamName)
  for (const query of queryClient.getQueryCache().findAll({ queryKey })) {
    const page: unknown = query.state.data
    if (!isPage(page) || !page.messages.some((m) => m.sequence === sequence)) continue
    queryClient.setQueryData<MessagesResponse>(
      query.queryKey,
      { ...page, messages: page.messages.filter((m) => m.sequence !== sequence) },
      { updatedAt: query.state.dataUpdatedAt },
    )
  }
  void queryClient.invalidateQueries({ queryKey, refetchType: 'none' })
}
