import { Code } from '@connectrpc/connect'
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createBookmark, deleteBookmark, setBookmarkNote, type Bookmark } from '@/api/bookmarks'
import { isErrorCode } from '@/api/errors'
import { sharedDataChanged } from '@/hooks/sharedData'
import { bookmarkKeys } from '../queries/bookmarkKeys'

/** Shows the change at once here, and has every tab read the list again. */
function changed(client: QueryClient, connectionId: string, change: (list: Bookmark[]) => Bookmark[]) {
  client.setQueryData<Bookmark[]>(bookmarkKeys.list(connectionId), (list) => list && change(list))
  sharedDataChanged(client, 'bookmarks')
}

const reread = (client: QueryClient) => client.invalidateQueries({ queryKey: bookmarkKeys.all })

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
