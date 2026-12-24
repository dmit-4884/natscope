import { NO_FRAMING } from '@/api/framing'
import type { MappingImportRow, MappingItem } from '@/api/mappings'
import { validateSubject } from '@/components/streams/config/streamConfigUtils'
import { stableJson } from '@/utils/stableJson'
import type { ImportedMapping } from './mappingFile'

export interface ReviewedMapping {
  /** Why it cannot be imported as it is. */
  problem?: string
  /** What the user should know before importing it. */
  warnings: string[]
  effect: 'add' | 'update' | 'same'
  /** The type of the mapping it updates, when that is another one. */
  before?: string
  /** What goes to the server; undefined with a problem. */
  row?: MappingImportRow
}

interface Known {
  stored: MappingItem[]
  sourceName: (id: string) => string
  /** Whether the source has the type; undefined while its types are not known. */
  hasType: (sourceId: string, messageType: string) => boolean | undefined
  /** Whether the source has the schema version; undefined while that is not known. */
  hasVersion: (sourceId: string, fingerprint: string) => boolean | undefined
}

/** What an import would do with each mapping of a file, given the source picked for it. */
export function reviewImport(mappings: (ImportedMapping & { sourceId: string })[], known: Known): ReviewedMapping[] {
  const key = (m: { pattern: string; sourceId: string }) => stableJson([m.pattern, m.sourceId])
  const count = new Map<string, number>()
  for (const m of mappings) count.set(key(m), (count.get(key(m)) ?? 0) + 1)
  const storedByKey = new Map(known.stored.map((m) => [key(m), m]))

  return mappings.map(({ pattern, messageType, framing, pinnedFingerprint, sourceId }) => {
    const review: ReviewedMapping = { warnings: [], effect: 'add' }
    const patternError = validateSubject(pattern)
    if (patternError) return { ...review, problem: patternError }
    if (!sourceId) return { ...review, problem: 'Pick a source.' }
    if (count.get(key({ pattern, sourceId }))! > 1) return { ...review, problem: 'The file has this pattern twice for the source.' }

    if (known.hasType(sourceId, messageType) === false) {
      review.warnings.push(`${known.sourceName(sourceId)} has no type ${messageType}, so nothing decodes until it does.`)
    }
    const isVersionMissing = !!pinnedFingerprint && known.hasVersion(sourceId, pinnedFingerprint) === false
    if (isVersionMissing) {
      review.warnings.push(`It was pinned to the schema version ${pinnedFingerprint.slice(0, 12)}, which ${known.sourceName(sourceId)} does not have. It will follow the active one.`)
    }
    review.row = { pattern, messageType, sourceId, framing, pinnedFingerprint: isVersionMissing ? undefined : pinnedFingerprint }

    const stored = storedByKey.get(key({ pattern, sourceId }))
    if (stored) {
      const pin = review.row.pinnedFingerprint ?? stored.pinnedFingerprint
      const isSame = stableJson([stored.messageType, stored.framing, stored.pinnedFingerprint]) === stableJson([messageType, framing ?? NO_FRAMING, pin])
      review.effect = isSame ? 'same' : 'update'
      if (stored.messageType !== messageType) review.before = stored.messageType
    }
    return review
  })
}
