import { describe, expect, it } from 'vitest'
import type { DecodeIssue, DecodeNotes } from '@/types/decode'
import { decodeMark } from './decodeLoss'

const notes = (change: Partial<DecodeNotes>): DecodeNotes => ({ status: 'complete', validBytes: 4, issues: [], issueCount: 0, ...change })
const issue = (change: Partial<DecodeIssue>): DecodeIssue => ({ kind: 'wrong_type', path: 'id', number: 1, wireType: 'varint', size: 2, detail: 'expected string', ...change })
const mark = (change: Parameters<typeof decodeMark>[0] | object) => decodeMark({ decoded: { id: null }, data_size: 4, ...change })

describe('decodeMark', () => {
  it('says nothing about a payload that is told in full, or that nothing decodes', () => {
    expect(mark({ decodeNotes: notes({}) })).toBeNull()
    expect(mark({ decoded: undefined })).toBeNull()
  })

  it('names what a partly decoded payload lacks', () => {
    expect(mark({ decodeNotes: notes({ status: 'partial', issues: [issue({})], issueCount: 1 }) })).toEqual({
      label: 'partly decoded', details: 'id: expected string', warning: true,
    })
    expect(mark({ decodeNotes: notes({ status: 'partial', issues: [issue({ kind: 'unresolved_any', path: 'sub', detail: 'unknown type a.B' })], issueCount: 1 }) })?.details).toBe('sub: unknown type a.B')
    expect(mark({ decodeNotes: notes({ status: 'partial', issues: [issue({ kind: 'unknown_field', path: '', number: 9 })], issueCount: 1 }) })?.warning).toBe(false)
    expect(mark({ decodeNotes: notes({ status: 'partial', validBytes: 2 }), decodeError: 'cut at byte 2' })).toMatchObject({ label: 'partly decoded', details: 'cut at byte 2' })
  })

  it('tells an empty payload from fields that hold their defaults', () => {
    expect(mark({ decodeNotes: notes({ validBytes: 0 }), data_size: 0 })?.label).toBe('empty payload')
  })

  it('says that a payload with a type did not decode', () => {
    expect(mark({ decoded: undefined, decodeError: 'wrong type' })).toMatchObject({ label: 'not decoded', details: 'wrong type' })
  })
})
