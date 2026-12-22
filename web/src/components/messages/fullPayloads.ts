import { Code } from '@connectrpc/connect'
import { isErrorCode } from '@/api/errors'
import type { Message } from '@/types/nats'

const PARALLEL_LOADS = 6

/** Replaces the clipped previews with full messages; counts the ones the stream no longer has. */
export async function withFullPayloads(
  messages: Message[],
  load: (sequence: number) => Promise<Message>,
): Promise<{ messages: Message[]; missing: number }> {
  const full = [...messages]
  const clipped = messages.flatMap((message, index) => (message.truncated ? [index] : []))
  let missing = 0
  let next = 0
  const worker = async () => {
    while (next < clipped.length) {
      const index = clipped[next++]
      const { sequence } = messages[index]
      if (!sequence) {
        missing++
        continue
      }
      try {
        full[index] = await load(sequence)
      } catch (error) {
        if (!isErrorCode(error, Code.NotFound)) throw error
        missing++
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL_LOADS, clipped.length) }, worker))
  return { messages: full, missing }
}
