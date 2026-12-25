import { useMemo } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { getMessages, type GetMessagesParams } from '@/api/messages'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { historyId } from '@/shared/domain/sequence'
import type { Message } from '@/types/nats'

type PageQuery = Pick<GetMessagesParams, 'subject_filter' | 'start_seq' | 'start_time' | 'direction'> & { limit: number }

/**
 * The stored messages of a stream, page after page. Reading them again reads every loaded page, each from where the one
 * before it ends, so the list is what the stream holds and has neither gaps nor repeats.
 */
export function useMessages(connectionId: string | null, streamName: string | null, { limit, ...query }: PageQuery, enabled = true) {
  const pages = useInfiniteQuery({
    queryKey: [CONNECTION_QUERY_PREFIX, connectionId, 'messages', streamName, 'pages', query, limit],
    queryFn: ({ pageParam, signal }) =>
      getMessages(
        streamName!,
        // A time only finds the first page; the ones after it go on from a sequence.
        { ...query, ...(pageParam === null ? {} : { start_seq: pageParam, start_time: undefined }), connection_id: connectionId!, limit },
        signal,
      ),
    initialPageParam: null as number | null,
    getNextPageParam: (page) => (page.has_more ? page.next_seq : undefined),
    enabled: enabled && !!connectionId && !!streamName,
    // Another page size shows the same messages, so they stay until the new pages come.
    placeholderData: (previous, last) =>
      last?.queryKey[1] === connectionId && last.queryKey[3] === streamName && JSON.stringify(last.queryKey[5]) === JSON.stringify(query) ? previous : undefined,
    staleTime: 0,
    // Each loaded page costs NATS a consumer, so a longer list is read again only when asked for or changed.
    refetchOnWindowFocus: ({ state }) => (state.data?.pages.length ?? 0) <= 1,
  })

  const messages = useMemo<Message[]>(() => {
    const all = pages.data?.pages.flatMap((page) => page.messages) ?? []
    const seen = new Set<string>()
    return all.filter((message) => {
      const id = historyId(message)
      return !seen.has(id) && seen.add(id)
    })
  }, [pages.data])

  const { data, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = pages
  return { messages, isLoaded: data !== undefined, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch }
}
