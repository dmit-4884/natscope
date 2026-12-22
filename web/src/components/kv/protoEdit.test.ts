import { describe, it, expect } from 'vitest'
import type { KVDecodedValue } from '@/types/management'
import { protoEditBlocker } from './protoEdit'

const target = { messageType: 'shop.Order', sourceId: 'src-1' }
const decoded: KVDecodedValue = { ...target, data: { id: 1 }, auto: false, validBytes: 0, unknownFields: 0 }

describe('protoEditBlocker', () => {
  it('lets a fully decoded value be edited', () => {
    expect(protoEditBlocker(target, decoded)).toBeNull()
  })

  it('lets a value that does not decode at all be replaced', () => {
    expect(protoEditBlocker(target, { ...decoded, data: undefined, error: 'unexpected EOF' })).toBeNull()
  })

  it('refuses a value with fields the schema does not know', () => {
    expect(protoEditBlocker(target, { ...decoded, unknownFields: 2 })?.reason).toContain('2 fields the schema does not know')
  })

  it('refuses a value of which only the start decoded', () => {
    expect(protoEditBlocker(target, { ...decoded, error: 'unexpected EOF', validBytes: 12 })?.reason).toContain('only its first 12 B decoded')
  })

  it('refuses a value read before its mapping changed', () => {
    expect(protoEditBlocker(target, undefined)?.reload).toBe(true)
    expect(protoEditBlocker(target, { ...decoded, messageType: 'shop.OrderV1' })?.reload).toBe(true)
    expect(protoEditBlocker(target, { ...decoded, sourceId: 'src-2' })?.reload).toBe(true)
  })
})
