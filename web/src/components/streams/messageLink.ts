import type { MessageIdentity } from '@/contexts/messages'
import { isAddressable } from '@/shared/domain/sequence'
import type { SelectedMessage } from '@/types/messages'

const LINK = /^(\d+)(?:-(\d+))?$/

/**
 * What the address of a stream says about the open message: its sequence and its time. The time keeps a link from opening
 * another message once the stream is made anew or the connection leads elsewhere. Null for a message that cannot be read again.
 */
export function messageLink({ sequence, timestamp }: Partial<MessageIdentity>): string | null {
  return sequence && isAddressable(sequence) ? `${sequence}-${timestamp}` : null
}

export const selectedLink = (message: SelectedMessage | null) => message && messageLink(message)

/** Reads the address; a link somebody wrote by hand may name the sequence alone. */
export function parseMessageLink(param: string | null): { sequence: number; timestamp?: number } | null {
  const [, sequence, timestamp] = LINK.exec(param ?? '') ?? []
  if (!Number(sequence) || !isAddressable(Number(sequence))) return null
  return { sequence: Number(sequence), ...(timestamp ? { timestamp: Number(timestamp) } : {}) }
}
