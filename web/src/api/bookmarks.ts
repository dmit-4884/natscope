import { timestampFromMs } from '@bufbuild/protobuf/wkt'
import { fromWireSequence, toWireSequence } from '@/shared/domain/sequence'
import { tsToMillis } from '@/utils/timestamp'
import type { Bookmark as PbBookmark } from '../gen/types/bookmarks/bookmarks_bookmark_pb'
import { bookmarksClient } from './grpc/clients'

export interface Bookmark {
  id: string
  streamName: string
  /** When the stream of the message was created: one made anew under the same name holds other messages. */
  streamCreatedAt: number
  sequence: number
  subject: string
  messageTime: number
  note: string
  createdAt: number
}

const toBookmark = (b: PbBookmark): Bookmark => ({
  id: b.id,
  streamName: b.streamName,
  streamCreatedAt: tsToMillis(b.streamCreatedAt),
  sequence: fromWireSequence(b.sequence).sequence,
  subject: b.subject,
  messageTime: tsToMillis(b.messageTime),
  note: b.note,
  createdAt: tsToMillis(b.createdAt),
})

export async function listBookmarks(connectionId: string, signal?: AbortSignal): Promise<Bookmark[]> {
  const { bookmarks } = await bookmarksClient.listBookmarks({ connectionId }, { signal })
  return bookmarks.map(toBookmark)
}

export async function createBookmark(
  connectionId: string,
  message: { streamName: string; sequence: number; timestamp: number },
): Promise<Bookmark> {
  const { bookmark } = await bookmarksClient.createBookmark({
    connectionId,
    streamName: message.streamName,
    sequence: toWireSequence(message.sequence),
    messageTime: timestampFromMs(message.timestamp),
  })
  return toBookmark(bookmark!)
}

export async function setBookmarkNote(id: string, note: string): Promise<Bookmark> {
  const { bookmark } = await bookmarksClient.updateBookmark({ id, note })
  return toBookmark(bookmark!)
}

export async function deleteBookmark(id: string): Promise<void> {
  await bookmarksClient.deleteBookmark({ id })
}
