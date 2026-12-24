import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { FilterValues } from '@/types/messages'
import { EMPTY_FILTERS } from '../searchQuery'
import { toLiveFilter, type FilterableMessage } from './liveFilter'
import { loadRegexCompiler, type RegexCompiler } from './regexEngine'

const message = (over: Partial<FilterableMessage> = {}): FilterableMessage => ({
  subject: 'orders.new',
  data_base64: btoa('{"customer":"Anna"}'),
  headers: { 'X-Trace': ['abc'], 'X-Tag': ['a', 'b'] },
  ...over,
})
let compile: RegexCompiler
beforeAll(async () => {
  compile = await loadRegexCompiler()
})
const accepts = (filters: Partial<FilterValues>, m = message()) => toLiveFilter({ ...EMPTY_FILTERS, ...filters }, compile).accepts(m)

describe('toLiveFilter', () => {
  it('lets everything through without filters', () => {
    expect(accepts({})).toBe(true)
  })

  it('checks the payload, ignoring case, in the raw and in the decoded form', () => {
    expect(accepts({ contentFilter: 'anna' })).toBe(true)
    expect(accepts({ contentFilter: 'bob' })).toBe(false)
    expect(accepts({ contentFilter: 'bob' }, message({ decoded: { customer: 'Bob' } }))).toBe(true)
  })

  it('finds the text the page shows, whatever the whitespace of the payload', () => {
    expect(accepts({ contentFilter: '"customer": "Anna"' })).toBe(true)
    expect(accepts({ contentFilter: 'customer : Anna' })).toBe(true)
    expect(accepts({ contentFilter: '"customer": "Ann"' })).toBe(false)
  })

  it('finds each value of a header and all of them together', () => {
    expect(accepts({ header: 'x-tag=b' })).toBe(true)
    expect(accepts({ header: 'X-Tag=a, b' })).toBe(true)
    expect(accepts({ header: 'X-Tag=c' })).toBe(false)
  })

  it('checks a regular expression as written and takes the flags of RE2', () => {
    expect(accepts({ contentFilter: 'ann[a-z]', contentRegex: true })).toBe(false)
    expect(accepts({ contentFilter: '(?i)ann[a-z]', contentRegex: true })).toBe(true)
  })

  it('takes flags in the middle of an expression, as the server does', () => {
    const payload = message({ data_base64: btoa('xaB') })
    expect(accepts({ contentFilter: 'a(?i)b', contentRegex: true }, payload)).toBe(true)
    expect(accepts({ contentFilter: 'b(?i)b', contentRegex: true }, payload)).toBe(false)
  })

  it('stays fast on a payload that makes a backtracking engine try every split', () => {
    const payload = message({ data_base64: btoa(`${'a'.repeat(50_000)}!`) })
    const started = performance.now()
    expect(accepts({ contentFilter: '^(a+)+$', contentRegex: true }, payload)).toBe(false)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('checks each message once', () => {
    const test = vi.fn(() => true)
    const filter = toLiveFilter({ ...EMPTY_FILTERS, contentFilter: 'x', contentRegex: true }, () => test)
    const m = message()
    expect([filter.accepts(m), filter.accepts(m)]).toEqual([true, true])
    expect(test).toHaveBeenCalledTimes(1)
  })

  it('lets messages through until the engine is there', () => {
    expect(toLiveFilter({ ...EMPTY_FILTERS, contentFilter: 'nothing', contentRegex: true }, null).accepts(message())).toBe(true)
  })

  it('says why an expression cannot be used and lets nothing through', () => {
    const filter = toLiveFilter({ ...EMPTY_FILTERS, contentFilter: 'a(', contentRegex: true }, compile)
    expect(filter.error).toMatch(/cannot use this expression/)
    expect(filter.accepts(message())).toBe(false)
  })

  it('checks a header by name, ignoring case, and by its exact value', () => {
    expect(accepts({ header: 'x-trace' })).toBe(true)
    expect(accepts({ header: 'X-Trace=abc' })).toBe(true)
    expect(accepts({ header: 'X-Trace=ABC' })).toBe(false)
    expect(accepts({ header: 'X-Other' })).toBe(false)
  })

  it('checks the subject as a pattern or as a part of the name', () => {
    expect(accepts({ subject: 'orders.*' })).toBe(true)
    expect(accepts({ subject: 'NEW' })).toBe(true)
    expect(accepts({ subject: 'payments.>' })).toBe(false)
  })
})
