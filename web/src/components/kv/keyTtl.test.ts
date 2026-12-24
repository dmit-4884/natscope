import { describe, expect, it } from 'vitest'
import { keyTtlRaisedTo } from './keyTtl'

describe('keyTtlRaisedTo', () => {
  it('returns the marker when the TTL is below it', () => {
    expect(keyTtlRaisedTo(5_000_000_000, 60_000_000_000, 5)).toBe(60_000_000_000)
  })

  it.each([
    [60_000_000_000, 60_000_000_000],
    [120_000_000_000, 60_000_000_000],
    [undefined, 60_000_000_000],
    [5_000_000_000, undefined],
  ])('returns nothing for %j against marker %j', (ttl, marker) => {
    expect(keyTtlRaisedTo(ttl, marker, 5)).toBeUndefined()
  })

  it('returns nothing for a bucket that keeps one revision', () => {
    expect(keyTtlRaisedTo(5_000_000_000, 60_000_000_000, 1)).toBeUndefined()
  })
})
