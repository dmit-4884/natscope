import { isMessageGone, OtherMessageError, type MessageIdentity } from '@/contexts/messages'
import type { Message } from '@/types/nats'
import { mapWithLimit } from '@/utils/async'

const PARALLEL_LOADS = 6

/**
 * Replaces the clipped previews with full messages; counts the ones the stream no longer has. An abort rejects, and the
 * messages not asked for yet are not loaded.
 */
export async function withFullPayloads(
  messages: Message[],
  load: (message: MessageIdentity, signal: AbortSignal) => Promise<Message>,
  signal: AbortSignal,
): Promise<{ messages: Message[]; missing: number }> {
  const full = [...messages]
  const clipped = messages.flatMap((message, index) => (message.truncated ? [index] : []))
  let missing = 0
  await mapWithLimit(clipped, PARALLEL_LOADS, async (index) => {
    if (signal.aborted) throw signal.reason
    const { sequence, timestamp } = messages[index]
    if (!sequence) {
      missing++
      return
    }
    try {
      full[index] = await load({ sequence, timestamp }, signal)
    } catch (error) {
      if (!isMessageGone(error) && !(error instanceof OtherMessageError)) throw error
      missing++
    }
  })
  return { messages: full, missing }
}
