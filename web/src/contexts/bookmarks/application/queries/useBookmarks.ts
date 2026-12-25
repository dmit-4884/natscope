import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listBookmarks, type Bookmark } from '@/api/bookmarks'
import { bookmarkKeys } from './bookmarkKeys'

/** The bookmarks of a connection, last added first. */
export function useBookmarks(connectionId: string | null) {
  return useQuery({
    queryKey: bookmarkKeys.list(connectionId),
    queryFn: ({ signal }) => listBookmarks(connectionId!, signal),
    enabled: !!connectionId,
  })
}

interface StreamBookmarks {
  /** The bookmark of a message. A message of a stream made anew has none, though its number had one. */
  of: (message: { sequence?: number; timestamp: number }) => Bookmark | undefined
  count: number
}

export function useStreamBookmarks(connectionId: string | null, streamName: string | null): StreamBookmarks {
  const { data } = useBookmarks(streamName ? connectionId : null)
  return useMemo(() => {
    const key = (sequence: number | undefined, time: number) => `${sequence}@${time}`
    const own = new Map((data ?? []).filter((b) => b.streamName === streamName).map((b) => [key(b.sequence, b.messageTime), b]))
    return { of: ({ sequence, timestamp }) => own.get(key(sequence, timestamp)), count: own.size }
  }, [data, streamName])
}
