import { describe, expect, it } from 'vitest'
import { INT64_MAX, parseWhole, toInt, UINT64_MAX } from './numbers'

const any = { min: -INT64_MAX, max: UINT64_MAX }

describe('parseWhole', () => {
  it.each([
    ['0', 0],
    [' 42 ', 42],
    ['-1', -1],
    ['1,000,000', 1_000_000],
    ['1 000 000', 1_000_000],
    ['1\u00a0000', 1000],
    ["1'000", 1000],
    ['1_000', 1000],
    ['29,000', 29_000],
    ['1e6', 1_000_000],
    ['1.5e3', 1500],
    ['2E+2', 200],
    ['9007199254740993', 9007199254740993n],
    ['18446744073709551615', 18446744073709551615n],
  ])('reads %j', (text, value) => {
    expect(parseWhole(text, any)).toEqual({ value })
  })

  it.each(['', 'abc', '1.5', '1.000', '12abc', '1,00', '1,0000', '1,000 000', '1.5e0', '0x10', '1e-3', '--1'])(
    'refuses %j',
    (text) => {
      expect(parseWhole(text, any).error).toMatch(/whole number/)
    },
  )

  it('names the bound a number is outside of', () => {
    expect(parseWhole('99999999999999999999', { min: -1, max: INT64_MAX }).error).toBe('Enter 9,223,372,036,854,775,807 or less')
    expect(parseWhole('-5', { min: 1, max: 10 }).error).toBe('Enter 1 or more')
  })
})

describe('toInt', () => {
  it('keeps the digits a number would lose', () => {
    expect(toInt(42n)).toBe(42)
    expect(toInt(9007199254740993n)).toBe(9007199254740993n)
  })
})
