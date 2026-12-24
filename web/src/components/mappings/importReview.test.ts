import { describe, expect, it } from 'vitest'
import { NO_FRAMING } from '@/api/framing'
import type { MappingItem } from '@/api/mappings'
import { reviewImport } from './importReview'

const stored: MappingItem[] = [
  { id: 'm1', pattern: 'orders.>', messageType: 'shop.Order', sourceId: 'acme', framing: NO_FRAMING, pinnedFingerprint: 'old', createdAt: 0, updatedAt: 0 },
]
const known = {
  stored,
  sourceName: () => 'acme',
  hasType: (_source: string, type: string) => type !== 'nope.Type',
  hasVersion: (_source: string, version: string) => version !== 'gone',
}
const review = (...mappings: object[]) =>
  reviewImport(mappings.map((m) => ({ pattern: 'orders.>', messageType: 'shop.Order', sourceId: 'acme', ...m })), known)

describe('reviewImport', () => {
  it('tells an added mapping from an updated and an unchanged one', () => {
    expect(review({ pattern: 'new.>' }, { messageType: 'shop.Refund' })).toMatchObject([
      { effect: 'add' },
      { effect: 'update', before: 'shop.Order' },
    ])
    expect(review({})).toMatchObject([{ effect: 'same' }])
    expect(review({ pinnedFingerprint: 'other' })).toMatchObject([{ effect: 'update' }])
  })

  it('leaves out what the server would refuse', () => {
    const wrong = review({ pattern: 'a..b' }, { pattern: 'b.>', sourceId: '' }, { pattern: 'c.>' }, { pattern: 'c.>' })
    expect(wrong.map((r) => r.row)).toEqual([undefined, undefined, undefined, undefined])
    expect(wrong[0].problem).toMatch(/empty parts/)
    expect(wrong[2].problem).toMatch(/twice/)
  })

  it('warns of a type or a pinned version the source does not have', () => {
    const [type, version] = review({ pattern: 'a.>', messageType: 'nope.Type' }, { pattern: 'b.>', pinnedFingerprint: 'gone' })
    expect(type.warnings[0]).toContain('acme has no type nope.Type')
    expect(type.row).toBeDefined()
    expect(version.warnings[0]).toContain('follow the active one')
    expect(version.row?.pinnedFingerprint).toBeUndefined()
  })
})
