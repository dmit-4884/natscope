import type { Bookmark } from '@/contexts/bookmarks'
import type { StreamInfo } from '@/types/nats'

/** Why the message of a bookmark is not to be found any more; null when it may be there, or nobody knows. */
export function lostReason(bookmark: Bookmark, streams: StreamInfo[] | undefined): string | null {
  if (!streams) return null
  const stream = streams.find(({ name }) => name === bookmark.streamName)
  if (!stream) return 'The stream was deleted'
  if (stream.created !== bookmark.streamCreatedAt) return 'The stream was made anew'
  if (stream.state && bookmark.sequence < Number(stream.state.first_seq)) return 'The message left the stream'
  return null
}

/** The bookmarks of a stream, or of all, whose note, subject, stream or number holds the text. */
export function findBookmarks(bookmarks: Bookmark[], text: string, streamName: string | null): Bookmark[] {
  const wanted = text.trim().toLowerCase()
  return bookmarks.filter(
    (b) =>
      (streamName === null || b.streamName === streamName) &&
      [b.note, b.subject, b.streamName, `#${b.sequence}`].some((field) => field.toLowerCase().includes(wanted)),
  )
}
