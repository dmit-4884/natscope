import { formatBytes } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import type { KVDecodedValue } from '@/types/management'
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
  if (decoded.unknownFields > 0) {
    return { reason: `This value is read-only here: it holds ${plural(decoded.unknownFields, 'field')} the schema does not know, and saving would drop them.` }
  }
  if (decoded.error && decoded.data !== undefined) {
    return { reason: `This value is read-only here: only its first ${formatBytes(decoded.validBytes)} decoded, and saving would drop the rest.` }
  }
  return null
}
