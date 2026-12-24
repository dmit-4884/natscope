import { useMemo } from 'react'
import { Code } from '@connectrpc/connect'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createBookmark, deleteBookmark, listBookmarks, setBookmarkNote, type Bookmark } from '@/api/bookmarks'
import { isErrorCode } from '@/api/errors'
import { sharedDataChanged } from '@/hooks/sharedData'

const keyOf = (connectionId: string | null) => ['bookmarks', connectionId]

/** The bookmarks of a connection, last added first. */
export function useBookmarks(connectionId: string | null) {
  return useQuery({
    queryKey: keyOf(connectionId),
    queryFn: ({ signal }) => listBookmarks(connectionId!, signal),
    enabled: !!connectionId,
  })
}

export type { Bookmark }

export interface StreamBookmarks {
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

/** Shows the change at once here, and has every tab read the list again. */
function changed(client: QueryClient, connectionId: string, change: (list: Bookmark[]) => Bookmark[]) {
  client.setQueryData<Bookmark[]>(keyOf(connectionId), (list) => list && change(list))
  sharedDataChanged(client, 'bookmarks')
}

const reread = (client: QueryClient) => client.invalidateQueries({ queryKey: ['bookmarks'] })

export function useCreateBookmark(connectionId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (message: { streamName: string; sequence: number; timestamp: number }) => createBookmark(connectionId, message),
    onSuccess: (added) => changed(client, connectionId, (list) => [added, ...list.filter((b) => b.id !== added.id)]),
    meta: { action: 'add the bookmark' },
  })
}

export function useSetBookmarkNote(connectionId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => setBookmarkNote(id, note),
    onSuccess: (saved) => changed(client, connectionId, (list) => list.map((b) => (b.id === saved.id ? saved : b))),
    onError: () => reread(client),
    meta: { action: 'save the note' },
  })
}

export function useDeleteBookmark(connectionId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      try {
        await deleteBookmark(id)
      } catch (error) {
        // Another tab was first, and that is what was asked for.
        if (!isErrorCode(error, Code.NotFound)) throw error
      }
    },
    onSuccess: (_, id) => changed(client, connectionId, (list) => list.filter((b) => b.id !== id)),
    meta: { action: 'delete the bookmark' },
  })
}
