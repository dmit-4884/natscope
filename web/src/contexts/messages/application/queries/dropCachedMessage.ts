import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import type { MessagesResponse } from '@/api/messages'
import { streamKeys } from '@/contexts/streams'

/** Takes a message that left its stream out of the lists on the screen, and has them read again. */
export function dropCachedMessage(queryClient: QueryClient, connectionId: string, streamName: string, sequence: number): void {
  const queryKey = [...streamKeys.messages(connectionId, streamName), 'pages']
  queryClient.setQueriesData<InfiniteData<MessagesResponse, number | null>>(
    { queryKey },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({ ...page, messages: page.messages.filter((m) => m.sequence !== sequence) })),
      },
  )
  void queryClient.invalidateQueries({ queryKey })
}
