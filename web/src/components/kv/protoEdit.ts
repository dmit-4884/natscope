import type { KVDecodedValue } from '@/types/management'
import { decodeLoss } from '../messages/decodeLoss'
import type { KVProtoTarget } from './useKVProtoTarget'

export interface EditBlocker {
  reason: string
  /** Reading the value again can lift the block. */
  reload?: boolean
}

/**
 * Why the JSON of a stored Protobuf value cannot be edited, or null. Saving builds the message from the JSON alone, so
 * whatever the JSON lacks would be lost.
 */
export function protoEditBlocker(target: KVProtoTarget, decoded: KVDecodedValue | undefined): EditBlocker | null {
  if (decoded?.messageType !== target.messageType || decoded.sourceId !== target.sourceId) {
    return { reason: `This value was read before its mapping gave it the type ${target.messageType}, so it is read-only here.`, reload: true }
  }
  const loss = decodeLoss(decoded.notes)
  return loss && { reason: `This value is read-only here, because saving would lose a part of it: ${loss.what}.` }
}
