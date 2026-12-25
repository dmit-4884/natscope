import { CONNECTION_QUERY_PREFIX } from '@/hooks/useConnectionQuery'
import { streamKeys } from '@/contexts/streams'
import type { MessageIdentity } from './storedMessage'

type Id = string | null

/** The keys of the messages of a stream go under streamKeys.messages, which finds them all. */
export const messageKeys = {
  /** Every loaded list of a stream. */
  lists: (connectionId: Id, streamName: Id) => [...streamKeys.messages(connectionId, streamName), 'pages'] as const,
  list: (connectionId: Id, streamName: Id, query: object, limit: number) => [...messageKeys.lists(connectionId, streamName), query, limit] as const,
  stored: (connectionId: Id, streamName: Id, message: MessageIdentity | null, maxPayloadBytes: number) =>
    [...streamKeys.messages(connectionId, streamName), 'stored', message, maxPayloadBytes] as const,
  linked: (connectionId: Id, streamName: Id, link: object | null, maxPayloadBytes: number) =>
    [...streamKeys.messages(connectionId, streamName), 'linked', link, maxPayloadBytes] as const,
  publishHistory: (connectionId: Id) => [CONNECTION_QUERY_PREFIX, connectionId, 'publishHistory'] as const,
}
