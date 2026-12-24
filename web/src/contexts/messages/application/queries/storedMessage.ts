import { Code } from '@connectrpc/connect'
import { isErrorCode } from '@/api/errors'
import { getMessage } from '@/api/messages'
import type { Message } from '@/types/nats'

/** A message as it was seen: its number alone may stand for another one by now. */
export interface MessageIdentity {
  sequence: number
  timestamp: number
}

/** The stream has another message under the number: it was made anew, or the connection leads to another server now. */
export class OtherMessageError extends Error {
  constructor(readonly sequence: number) {
    super(`#${sequence} is another message now: the stream was made anew, or the connection leads to another server`)
  }
}

export const isMessageGone = (error: unknown) => isErrorCode(error, Code.NotFound)

/** Reads the very message that was seen, whole unless `maxPayloadBytes` cuts it; throws when it is not there any more. */
export async function readStored(
  connectionId: string,
  streamName: string,
  { sequence, timestamp }: MessageIdentity,
  signal?: AbortSignal,
  maxPayloadBytes = 0,
): Promise<Message> {
  const stored = await getMessage(connectionId, streamName, sequence, signal, maxPayloadBytes)
  if (stored.timestamp !== timestamp) throw new OtherMessageError(sequence)
  return stored
}
