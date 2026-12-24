import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { randomUuid } from './uuid'
import { helpers, jsonSyntaxError, processHelpers } from './helpers'

vi.mock('./uuid', () => ({ randomUuid: vi.fn(() => '3f2b8c1e-0d4a-4f6b-9a7c-1e2d3c4b5a69') }))

describe('helpers', () => {
  describe('helpers array', () => {
    it('has UUID helper', () => {
      const uuid = helpers.find((h) => h.name === 'UUID')
      expect(uuid).toBeDefined()
      expect(uuid!.template).toBe('{{uuid}}')
      // UUID format
      const value = uuid!.generate()
      expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
    })

    it('has Timestamp helper', () => {
      const ts = helpers.find((h) => h.name === 'Timestamp')
      expect(ts).toBeDefined()
      const value = ts!.generate()
      expect(new Date(value).toString()).not.toBe('Invalid Date')
    })

    it('has Unix helper', () => {
      const unix = helpers.find((h) => h.name === 'Unix')
      expect(unix).toBeDefined()
      const value = Number(unix!.generate())
      expect(value).toBeGreaterThan(0)
    })

    it('has Random Int helper', () => {
      const randInt = helpers.find((h) => h.name === 'Random Int')
      expect(randInt).toBeDefined()
      const value = Number(randInt!.generate())
      expect(value).toBeGreaterThanOrEqual(1)
      expect(value).toBeLessThanOrEqual(1000)
    })

    it('has Random String helper', () => {
      const randStr = helpers.find((h) => h.name === 'Random String')
      expect(randStr).toBeDefined()
      const value = randStr!.generate()
      expect(value.length).toBe(8)
    })

    it('has Date helper', () => {
      const date = helpers.find((h) => h.name === 'Date')
      expect(date).toBeDefined()
      expect(date!.generate()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    })

    it('has Time helper', () => {
      const time = helpers.find((h) => h.name === 'Time')
      expect(time).toBeDefined()
      expect(time!.generate()).toMatch(/^\d{2}:\d{2}:\d{2}$/)
    })
  })

  describe('processHelpers', () => {
    // Mock the UUIDs and Date.now for deterministic tests
    let uuidCounter: number

    beforeEach(() => {
      uuidCounter = 0
      vi.mocked(randomUuid).mockImplementation(() => `00000000-0000-0000-0000-${String(++uuidCounter).padStart(12, '0')}`)
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('replaces UUID template', () => {
      const result = processHelpers('id: {{uuid}}')
      expect(result).toContain('00000000-0000-0000-0000-000000000001')
    })

    it('replaces multiple templates with different values', () => {
      const result = processHelpers('{{uuid}} {{uuid}}')
      // Each replacement should generate a new value
      expect(result).toContain('00000000-0000-0000-0000-000000000001')
    })

    it('shared helpers ($ prefix) reuse the same value', () => {
      const result = processHelpers('{{$uuid}} and {{$uuid}}')
      // Both should have the same value
      const parts = result.split(' and ')
      expect(parts[0]).toBe(parts[1])
    })

    it('passes shared values between calls', () => {
      const shared: Record<string, string> = {}
      const result1 = processHelpers('id: {{$uuid}}', shared)
      const result2 = processHelpers('ref: {{$uuid}}', shared)
      // Both should contain the same UUID
      const uuid1 = result1.replace('id: ', '')
      const uuid2 = result2.replace('ref: ', '')
      expect(uuid1).toBe(uuid2)
    })

    it('returns text unchanged when no templates', () => {
      expect(processHelpers('no templates here')).toBe('no templates here')
    })

    it('makes no JSON of a helper that stands alone, as in a header or a subject', () => {
      for (const text of ['{{uuid}}', ' {{uuid}} ', '{{unix}}', 'orders.{{uuid}}']) expect(processHelpers(text)).not.toContain('"')
    })

    it('fills in numbers bare and texts in quotes inside of JSON, and leaves other text alone', () => {
      expect(processHelpers('{"n":{{unix}},"a":[{{unix_ms}}],"s":"at {{unix}}","d":{{date}}}')).toMatch(
        /^\{"n":\d+,"a":\[\d+\],"s":"at \d+","d":"\d{4}-\d\d-\d\d"\}$/,
      )
      expect(processHelpers('Date: {{date}} time: {{time}}')).toMatch(/^Date: \d{4}-\d\d-\d\d time: \d\d:\d\d:\d\d$/)
      expect(processHelpers('{"a":{{nothing}}}')).toBe('{"a":{{nothing}}}')
      expect(processHelpers('[{"d":{{date}}},{{date}}]')).toMatch(/^\[\{"d":"[\d-]+"\},"[\d-]+"\]$/)
    })

    it('takes the date and the time from one clock', () => {
      vi.useFakeTimers()
      const now = new Date(2026, 11, 24, 0, 30, 5)
      vi.setSystemTime(now)
      expect(processHelpers('{{date}} {{time}}')).toBe('2026-12-24 00:30:05')
      vi.useRealTimers()
    })

    it('handles JSON context with quotes', () => {
      const result = processHelpers('{"id": {{uuid}}}')
      // In JSON context (after :), value should be quoted
      expect(result).toMatch(/"id":\s*"[^"]+"/i)
    })
  })
})

describe('jsonSyntaxError', () => {
  it('accepts empty input and valid JSON', () => {
    expect(jsonSyntaxError('')).toBeNull()
    expect(jsonSyntaxError('  ')).toBeNull()
    expect(jsonSyntaxError('{"a":1}')).toBeNull()
  })

  it('expands helpers before parsing', () => {
    expect(jsonSyntaxError('{"id": {{uuid}}}')).toBeNull()
  })

  it('reports the parse error for invalid JSON', () => {
    expect(jsonSyntaxError('{"a":')).toEqual(expect.any(String))
    expect(jsonSyntaxError('plain text')).toEqual(expect.any(String))
  })
})
