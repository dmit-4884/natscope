import { describe, it, expect } from 'vitest'
import type { DecodeIssue, DecodeNotes } from '@/types/decode'
import type { KVDecodedValue } from '@/types/management'
import { protoEditBlocker } from './protoEdit'

const target = { messageType: 'shop.Order', sourceId: 'src-1' }
const notes: DecodeNotes = { status: 'complete', validBytes: 2, issues: [], issueCount: 0 }
const decoded: KVDecodedValue = { ...target, data: { id: 1 }, auto: false, notes }
const unknown: DecodeIssue = { kind: 'unknown_field', path: '', number: 9, wireType: 'varint', size: 2, detail: '' }

describe('protoEditBlocker', () => {
  it('lets a fully decoded value be edited', () => {
    expect(protoEditBlocker(target, decoded)).toBeNull()
  })

  it('lets a value that does not decode at all be replaced', () => {
    expect(protoEditBlocker(target, { ...decoded, data: undefined, error: 'plain text', notes: { ...notes, status: 'mismatch' } })).toBeNull()
  })

  it('refuses a value with fields the schema does not know', () => {
    expect(protoEditBlocker(target, { ...decoded, notes: { ...notes, status: 'partial', issues: [unknown, unknown], issueCount: 2 } })?.reason).toContain('2 fields the schema does not know')
  })

  it('refuses a value of which only the start decoded', () => {
    expect(protoEditBlocker(target, { ...decoded, error: 'unexpected EOF', notes: { ...notes, status: 'partial', validBytes: 12 } })?.reason).toContain('only its first 12 B decoded')
  })

  it('refuses a value with a part the JSON tells differently, and names it', () => {
    const issue: DecodeIssue = { ...unknown, kind: 'invalid_value', path: 'due', detail: 'seconds out of range' }
    const reason = protoEditBlocker(target, { ...decoded, notes: { ...notes, status: 'partial', issues: [unknown, issue], issueCount: 2 } })?.reason
    expect(reason).toContain('due did not decode: seconds out of range')
  })

  it('refuses a value read before its mapping changed', () => {
    expect(protoEditBlocker(target, undefined)?.reload).toBe(true)
    expect(protoEditBlocker(target, { ...decoded, messageType: 'shop.OrderV1' })?.reload).toBe(true)
    expect(protoEditBlocker(target, { ...decoded, sourceId: 'src-2' })?.reload).toBe(true)
  })
})
