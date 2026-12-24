import { NO_FRAMING, type Framing } from '@/api/framing'
import type { MappingItem } from '@/api/mappings'

/** What the form of a mapping edits. */
export interface MappingValues {
  sourceId: string
  messageType: string
  pattern: string
  framing: Framing
  /** Fingerprint of the pinned schema version; empty follows the active one. */
  pinnedFingerprint: string
}

export const NEW_MAPPING: MappingValues = { sourceId: '', messageType: '', pattern: '', framing: NO_FRAMING, pinnedFingerprint: '' }

export function valuesOf({ sourceId, messageType, pattern, framing, pinnedFingerprint = '' }: MappingItem): MappingValues {
  return { sourceId, messageType, pattern, framing, pinnedFingerprint }
}
