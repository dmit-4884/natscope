import { useQuery } from '@tanstack/react-query'
import { getMessage } from '@/api/messages'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { readStored } from './storedMessage'

/** Reads the message a link names. A link without the time takes whatever message has the number. */
export function useLinkedMessage(
  connectionId: string | null,
  streamName: string | null,
  link: { sequence: number; timestamp?: number } | null,
  maxPayloadBytes: number,
) {
  return useQuery({
    queryKey: [CONNECTION_QUERY_PREFIX, connectionId, 'messages', streamName, 'linked', link, maxPayloadBytes],
    queryFn: ({ signal }) => {
      const { sequence, timestamp } = link!
      return timestamp === undefined
        ? getMessage(connectionId!, streamName!, sequence, signal, maxPayloadBytes)
        : readStored(connectionId!, streamName!, { sequence, timestamp }, signal, maxPayloadBytes)
    },
    enabled: !!connectionId && !!streamName && link !== null,
    // It opens a message once; what is open is kept fresh on its own.
    gcTime: 0,
    staleTime: Infinity,
  })
}
