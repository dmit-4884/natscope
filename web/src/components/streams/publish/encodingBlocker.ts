import type { MappingLookup } from '@/contexts/mappings'
import type { EncodingMode } from '@/stores/drafts/messageParts'

/** Why the payload cannot be sent yet without guessing how to encode it, or null. JSON mode sends it as typed, so it never waits. */
export function encodingBlocker(mode: EncodingMode, lookup: MappingLookup, mappedType: string | null): string | null {
  if (mode === 'json') return null
  if (lookup === 'loading') return 'Loading the subject mappings'
  if (lookup === 'failed') return 'Retry the subject mappings or pick JSON'
  if (mode === 'proto' && !mappedType) return 'No Protobuf type is mapped to this subject; pick JSON to send it as typed'
  return null
}
