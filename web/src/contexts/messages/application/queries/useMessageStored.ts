import { Code } from '@connectrpc/connect'
import { isErrorCode } from '@/api/errors'
import { getMessage } from '@/api/messages'
import { useConnectionQuery } from '@/hooks/useConnectionQuery'

interface StoredMessage {
  sequence: number
  subject: string
  timestamp: number
}

/** Whether the stream still holds this very message; a stream made anew has another one under its sequence. */
export function useMessageStored(connectionId: string, streamName: string, { sequence, subject, timestamp }: StoredMessage) {
  return useConnectionQuery({
    key: ['messages', streamName, 'stored', sequence, timestamp],
    connectionId,
    fetcher: async (signal) => {
      try {
        // One byte of the payload is enough to know.
        const stored = await getMessage(connectionId, streamName, sequence, signal, 1)
        return stored.subject === subject && stored.timestamp === timestamp
      } catch (error) {
        if (isErrorCode(error, Code.NotFound)) return false
        throw error
      }
    },
    retry: false,
    // Another client may have purged the stream since the message was looked at last.
    staleTime: 0,
  })
}
