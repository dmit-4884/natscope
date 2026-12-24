import { describe, expect, it } from 'vitest'
import { NO_FRAMING } from '@/api/framing'
import type { MappingItem } from '@/api/mappings'
import { mappingsToJson, parseMappings } from './mappingFile'

const item: MappingItem = { id: 'm1', pattern: 'orders.>', messageType: 'shop.Order', sourceId: 's', framing: NO_FRAMING, createdAt: 0, updatedAt: 0 }

describe('mappingFile', () => {
  it('keeps the framing and the pinned version, but not the source', () => {
    const framing = { kind: 'custom' as const, schemaId: 0, prefix: new Uint8Array([0xca, 0xfe]), suffix: new Uint8Array() }
    const text = mappingsToJson([{ ...item, framing, pinnedFingerprint: 'abc' }, { ...item, pattern: 'refunds.>' }])
    expect(JSON.parse(text).mappings).toEqual([
      { pattern: 'orders.>', messageType: 'shop.Order', framing: { kind: 'custom', prefixHex: 'cafe' }, pinnedFingerprint: 'abc' },
      { pattern: 'refunds.>', messageType: 'shop.Order' },
    ])
    expect(parseMappings(text)).toEqual({
      ok: true,
      mappings: [
        { pattern: 'orders.>', messageType: 'shop.Order', framing, pinnedFingerprint: 'abc' },
        { pattern: 'refunds.>', messageType: 'shop.Order', framing: undefined, pinnedFingerprint: undefined },
      ],
    })
  })

  const file = (mapping: object) => JSON.stringify({ version: 3, mappings: [mapping] })
  it.each([
    ['{', 'not valid JSON'],
    ['{"version":1,"exported_at":1,"sections":{}}', 'Import it in Settings, Workspace'],
    ['{"version":1,"templates":[]}', 'Import it in Settings, Templates'],
    ['{"version":2,"mappings":[]}', 'version 2'],
    ['{"version":3,"mappings":[]}', 'no mappings'],
    [file({ messageType: 'x.Y' }), 'Mapping 1 has no "pattern"'],
    [file({ pattern: 'a.>', messageType: 'x.Y', framing: { kind: 'zstd' } }), '"framing"'],
  ])('says what is wrong with %s', (text, error) => {
    expect(parseMappings(text)).toEqual({ ok: false, error: expect.stringContaining(error) as string })
  })
})
