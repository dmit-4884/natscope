import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KVEntry } from '@/types/management'
import { recheckExpiry } from './useKVKey'

const SECOND_NS = 1_000_000_000
const entry = (ttl?: number): KVEntry => ({ bucket: 'B', key: 'k', value: '', revision: 1, created: 1_000_000, operation: 'put', ttl })

describe('recheckExpiry', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('looks for a key once its time is up, be it its own or that of the bucket', () => {
    expect(recheckExpiry(entry(3 * SECOND_NS), null, undefined)).toBe(3_500)
    expect(recheckExpiry(entry(), null, 6 * SECOND_NS)).toBe(6_500)
    expect(recheckExpiry(entry(9 * SECOND_NS), null, 6 * SECOND_NS)).toBe(6_500)
  })

  it('goes on looking for one that outlives its time, and stops when it is gone', () => {
    vi.setSystemTime(1_010_000)
    expect(recheckExpiry(entry(3 * SECOND_NS), null, undefined)).toBe(5_000)
    expect(recheckExpiry(entry(3 * SECOND_NS), new Error('key not found'), undefined)).toBe(false)
  })

  it('leaves a key that stays alone, and sets no timer longer than a browser takes', () => {
    expect(recheckExpiry(entry(), null, undefined)).toBe(false)
    expect(recheckExpiry(entry(), null, 0)).toBe(false)
    expect(recheckExpiry(entry(), null, 365 * 86_400 * SECOND_NS)).toBe(3_600_000)
  })
})
