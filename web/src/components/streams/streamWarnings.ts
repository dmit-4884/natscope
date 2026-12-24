import type { StreamInfo } from '@/types/nats'
import { formatBytes, formatCount } from '@/utils/formatters'

/** Why messages sent to a stream do not stay in it although nothing looks broken. */
export function streamWarnings(stream: StreamInfo): string[] {
  const { state, config } = stream
  if (!state || config.sealed) return []
  const { max_msgs: maxMsgs = -1, max_bytes: maxBytes = -1 } = config
  const warnings: string[] = []

  if (config.discard === 'new' && state.messages > 0) {
    if (maxMsgs > 0 && state.messages >= maxMsgs) {
      warnings.push(
        `This stream is full (${formatCount(state.messages)} of ${formatCount(maxMsgs)} messages) and refuses new ones, because its Discard Policy is New. Raise Max Messages or remove messages.`,
      )
    } else if (maxBytes > 0 && Number(maxBytes) - state.bytes < state.bytes / state.messages) {
      warnings.push(
        `This stream is full (${formatBytes(state.bytes)} of ${formatBytes(maxBytes)}) and refuses new messages, because its Discard Policy is New. Raise Max Bytes or remove messages.`,
      )
    }
  }
  if (config.retention === 'interest' && stream.consumer_count === 0) {
    warnings.push('This stream has no consumers. With Interest retention it keeps a message only while a consumer waits for it, so everything published now is dropped at once.')
  }
  return warnings
}
