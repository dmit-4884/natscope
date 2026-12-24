import type { MessageHeaders } from '@/types/messages'
import { rowsOfHeaders } from '@/utils/messageHeaders'

export const EXPECTED_STREAM_HEADER = 'Nats-Expected-Stream'

/** The headers as they reach the stream: the server adds the one that names it, except to a counter increment. */
export function sentHeaders(headers: MessageHeaders, streamName: string, isIncrement: boolean): MessageHeaders {
  return isIncrement ? headers : { [EXPECTED_STREAM_HEADER]: [streamName], ...headers }
}

/** The bytes the headers add to a message; max_msg_size of a stream covers them too. */
export function headerBytes(headers: MessageHeaders): number {
  const lines = rowsOfHeaders(headers).map(({ key, value }) => `${key}: ${value}\r\n`)
  return new TextEncoder().encode(`NATS/1.0\r\n${lines.join('')}\r\n`).length
}
