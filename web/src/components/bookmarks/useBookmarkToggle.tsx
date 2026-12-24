import { useCallback, useState } from 'react'
import { useCreateBookmark, useDeleteBookmark, type Bookmark } from '@/contexts/bookmarks'
import { DestructiveConfirm } from '@/components/ui'

export interface MarkedMessage {
  sequence: number
  timestamp: number
}

/** Adds and deletes the bookmarks of a stream. A note is typed by hand, so deleting one with a note asks first. */
export function useBookmarkToggle(connectionId: string, streamName: string) {
  const { mutate: create, isPending: isAdding } = useCreateBookmark(connectionId)
  const { mutateAsync: remove, isPending: isDeleting } = useDeleteBookmark(connectionId)
  const [asked, setAsked] = useState<Bookmark | null>(null)
  const isBusy = isAdding || isDeleting

  const toggle = useCallback(
    (message: MarkedMessage, bookmark: Bookmark | undefined) => {
      if (isBusy) return
      if (!bookmark) create({ streamName, sequence: message.sequence, timestamp: message.timestamp })
      else if (bookmark.note) setAsked(bookmark)
      // The failure is on the screen by now.
      else remove(bookmark.id).catch(() => undefined)
    },
    [isBusy, create, remove, streamName],
  )

  const confirm = (
    <DestructiveConfirm
      isOpen={asked !== null}
      title="Delete bookmark"
      description={
        <>
          The bookmark of message <strong>#{asked?.sequence}</strong> goes with its note: <em className="break-words">{asked?.note}</em>. The message
          stays in the stream.
        </>
      }
      onCancel={() => setAsked(null)}
      onConfirm={() => remove(asked!.id).then(() => setAsked(null), () => undefined)}
    />
  )
  return { toggle, confirm }
}
