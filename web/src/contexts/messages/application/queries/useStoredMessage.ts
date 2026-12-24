import { queryOptions, useQuery } from '@tanstack/react-query'
import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { readStored, type MessageIdentity } from './storedMessage'

/**
 * A message that was seen before, as the stream has it now. It is read again with the lists of its stream, so a new schema
 * decodes it anew and a deletion shows. Fails with OtherMessageError when the number stands for another message.
 * `maxPayloadBytes` cuts the payload; 0 reads all of it.
 */
export function storedMessageQuery(connectionId: string | null, streamName: string | null, message: MessageIdentity | null, maxPayloadBytes: number) {
  // A caller may pass a whole message, whose payload has no place in a key.
  const identity = message && { sequence: message.sequence, timestamp: message.timestamp }
  return queryOptions({
    queryKey: [CONNECTION_QUERY_PREFIX, connectionId, 'messages', streamName, 'stored', identity, maxPayloadBytes],
    queryFn: ({ signal }) => readStored(connectionId!, streamName!, identity!, signal, maxPayloadBytes),
    enabled: !!connectionId && !!streamName && identity !== null,
    staleTime: 0,
  })
}

export function useStoredMessage(connectionId: string | null, streamName: string | null, message: MessageIdentity | null, maxPayloadBytes = 0) {
  return useQuery({
    ...storedMessageQuery(connectionId, streamName, message, maxPayloadBytes),
    // The beginning of the payload stays until all of it is there.
    placeholderData: (previous, query) => {
      const before = query?.queryKey[5] as MessageIdentity | null | undefined
      return before?.sequence === message?.sequence && before?.timestamp === message?.timestamp ? previous : undefined
    },
    refetchOnWindowFocus: true,
  })
}
