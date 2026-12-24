import type { MappingImportRow, MappingItem } from '@/api/mappings'
import { exportFraming, importFraming, type ExportedFraming } from '@/components/mappings/framingExport'

interface Source {
  id: string
  name: string
}

/** A mapping in the file of the connections; the name finds its source on another machine, where the id is another. */
interface ExportedMapping {
  pattern: string
  messageType: string
  sourceId: string
  sourceName?: string
  pinnedFingerprint?: string
  framing?: ExportedFraming
}

export function exportMappings(mappings: MappingItem[], sources: Source[]): ExportedMapping[] {
  return mappings.map((m) => ({
    pattern: m.pattern,
    messageType: m.messageType,
    sourceId: m.sourceId,
    sourceName: sources.find(({ id }) => id === m.sourceId)?.name,
    pinnedFingerprint: m.pinnedFingerprint,
    framing: exportFraming(m.framing),
  }))
}

export interface ReadMappings {
  rows: MappingImportRow[]
  /** Mappings left out because their proto source is not here: the pattern, with the source when the file names it. */
  withoutSource: string[]
  malformed: number
}

/** Reads the mappings of a file and finds their sources among those that are here. */
export function readMappings(raw: unknown, sources: Source[]): ReadMappings {
  const read: ReadMappings = { rows: [], withoutSource: [], malformed: 0 }
  if (!Array.isArray(raw)) return read
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  for (const entry of raw) {
    const m = (entry ?? {}) as Record<keyof ExportedMapping, unknown>
    const framing = importFraming(m.framing)
    const [pattern, messageType, sourceId, sourceName] = [text(m.pattern), text(m.messageType), text(m.sourceId), text(m.sourceName)]
    if (!pattern || !messageType || (!sourceId && !sourceName) || framing === null) {
      read.malformed++
      continue
    }
    const source = sources.find((s) => (sourceName ? s.name === sourceName : s.id === sourceId))
    if (!source) {
      read.withoutSource.push(sourceName ? `${pattern} (${sourceName})` : pattern)
      continue
    }
    read.rows.push({ pattern, messageType, sourceId: source.id, framing, pinnedFingerprint: text(m.pinnedFingerprint) || undefined })
  }
  return read
}
