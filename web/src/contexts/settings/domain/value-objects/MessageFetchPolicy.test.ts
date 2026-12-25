import { describe, it, expect } from 'vitest'
import { MessageFetchPolicy, MESSAGE_FETCH_POLICY_DEFAULTS } from './MessageFetchPolicy'

describe('MessageFetchPolicy', () => {
  it('default() returns the defaults', () => {
    const p = MessageFetchPolicy.default()
    expect(p.toObject()).toEqual(MESSAGE_FETCH_POLICY_DEFAULTS)
  })

  it('shows the preview cap the server applies while none is set', () => {
    expect(MessageFetchPolicy.fromPartial({}).maxPayloadBytesInList).toBe(4 * 1024)
  })

  it('fromPartial fills in defaults for missing fields', () => {
    const p = MessageFetchPolicy.fromPartial({ defaultPageSize: 100 })
    expect(p.defaultPageSize).toBe(100)
    expect(p.fetchMethod).toBe('consumer')
  })

  it('fromPartial falls back to default for unknown enum values', () => {
    const p = MessageFetchPolicy.fromPartial({ fetchMethod: 'garbage' })
    expect(p.fetchMethod).toBe('consumer')
  })

  describe('export fields', () => {
    it('default export format is json with the standard range limit', () => {
      const p = MessageFetchPolicy.default()
      expect(p.defaultExportFormat).toBe('json')
      expect(p.exportRangeLimit).toBe(50000)
    })

    it('fromPartial accepts a valid export format', () => {
      const p = MessageFetchPolicy.fromPartial({ defaultExportFormat: 'csv' })
      expect(p.defaultExportFormat).toBe('csv')
    })

    it('fromPartial falls back to json for an unknown export format', () => {
      const p = MessageFetchPolicy.fromPartial({ defaultExportFormat: 'xml' })
      expect(p.defaultExportFormat).toBe('json')
    })
  })

  describe('type detection', () => {
    it('is on by default and when the server sends nothing', () => {
      expect(MessageFetchPolicy.default().detectTypes).toBe(true)
      expect(MessageFetchPolicy.fromPartial({}).detectTypes).toBe(true)
    })

    it('keeps an explicit off through fromPartial', () => {
      const off = MessageFetchPolicy.fromPartial({ detectTypes: false })
      expect(off.detectTypes).toBe(false)
    })
  })
})
