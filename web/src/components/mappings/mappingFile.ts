import type { Framing } from '@/api/framing'
import type { MappingItem } from '@/api/mappings'
import { exportFraming, importFraming, type ExportedFraming } from './framingExport'

const VERSION = 3

/**
 * The file has no sources, because their ids mean nothing on another machine: whoever imports it picks them. A pinned
 * version goes by its fingerprint, which is the same wherever the same schema was compiled.
 */
interface MappingFile {
  version: typeof VERSION
  mappings: Array<{ pattern: string; messageType: string; framing?: ExportedFraming; pinnedFingerprint?: string }>
}

/** A mapping of a file, still without a source. */
export interface ImportedMapping {
  pattern: string
  messageType: string
  framing?: Framing
  pinnedFingerprint?: string
}

export type ParsedMappings = { ok: true; mappings: ImportedMapping[] } | { ok: false; error: string }

export function mappingsToJson(items: MappingItem[]): string {
  const file: MappingFile = {
    version: VERSION,
    mappings: items.map(({ pattern, messageType, framing, pinnedFingerprint }) => ({
      pattern,
      messageType,
      framing: exportFraming(framing),
      pinnedFingerprint,
    })),
  }
  return JSON.stringify(file, null, 2)
}

export function parseMappings(text: string): ParsedMappings {
  const wrong = (error: string): ParsedMappings => ({ ok: false, error })
  let file: Record<string, unknown>
  try {
    file = JSON.parse(text) as Record<string, unknown>
  } catch {
    return wrong('This is not valid JSON.')
  }
  if (!file || typeof file !== 'object') return wrong('Expected an object with a "mappings" array.')
  if (file.sections) return wrong('This is an export of the whole workspace. Import it in Settings, Workspace.')
  if (file.templates) return wrong('This is an export of templates. Import it in Settings, Templates.')
  if (!Array.isArray(file.mappings)) return wrong('The "mappings" array is missing.')
  if (file.version !== VERSION) return wrong(`This is a file of version ${JSON.stringify(file.version)}, and Natscope reads version ${VERSION}.`)
  if (file.mappings.length === 0) return wrong('There are no mappings in it.')

  const mappings: ImportedMapping[] = []
  for (const [i, raw] of (file.mappings as Record<string, unknown>[]).entries()) {
    const place = `Mapping ${i + 1}`
    if (!raw || typeof raw !== 'object') return wrong(`${place} is not an object.`)
    const { pattern, messageType, pinnedFingerprint } = raw
    if (typeof pattern !== 'string' || !pattern.trim()) return wrong(`${place} has no "pattern".`)
    if (typeof messageType !== 'string' || !messageType.trim()) return wrong(`${place} has no "messageType".`)
    if (pinnedFingerprint !== undefined && typeof pinnedFingerprint !== 'string') return wrong(`${place}: "pinnedFingerprint" must be a string.`)
    const framing = importFraming(raw.framing)
    if (framing === null) return wrong(`${place}: "framing" is not one Natscope knows.`)
    mappings.push({ pattern: pattern.trim(), messageType: messageType.trim(), framing, pinnedFingerprint: pinnedFingerprint || undefined })
  }
  return { ok: true, mappings }
}
