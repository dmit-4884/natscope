import { describe, expect, it } from 'vitest'
import type { FilterValues } from '@/types/messages'
import { EMPTY_FILTERS } from '../searchQuery'
import { toLiveFilter, type FilterableMessage } from './liveFilter'

const message = (over: Partial<FilterableMessage> = {}): FilterableMessage => ({
  subject: 'orders.new',
  data_base64: btoa('{"customer":"Anna"}'),
  headers: { 'X-Trace': 'abc' },
  ...over,
})
const accepts = (filters: Partial<FilterValues>, m = message()) => toLiveFilter({ ...EMPTY_FILTERS, ...filters }).accepts(m)

describe('toLiveFilter', () => {
  it('lets everything through without filters', () => {
    expect(accepts({})).toBe(true)
  })

  it('checks the payload, ignoring case, in the raw and in the decoded form', () => {
    expect(accepts({ contentFilter: 'anna' })).toBe(true)
    expect(accepts({ contentFilter: 'bob' })).toBe(false)
    expect(accepts({ contentFilter: 'bob' }, message({ decoded: { customer: 'Bob' } }))).toBe(true)
  })

  it('checks a regular expression as written and takes the flags of RE2', () => {
    expect(accepts({ contentFilter: 'ann[a-z]', contentRegex: true })).toBe(false)
    expect(accepts({ contentFilter: '(?i)ann[a-z]', contentRegex: true })).toBe(true)
  })

  it('says why an expression cannot be used and lets nothing through', () => {
    const filter = toLiveFilter({ ...EMPTY_FILTERS, contentFilter: 'a(', contentRegex: true })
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
