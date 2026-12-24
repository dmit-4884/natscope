import { describe, expect, it } from 'vitest'
import { durationText, parseDuration, parseTtl } from './duration'

const S = 1_000_000_000

describe('parseDuration', () => {
  it.each([
    ['1h', 3600 * S],
    ['30m', 1800 * S],
    ['1h30m', 5400 * S],
    ['1h 30m', 5400 * S],
    ['90s', 90 * S],
    ['500ms', 500_000_000],
    ['30ns', 30],
    ['2d', 172_800 * S],
    ['1.5h', 5400 * S],
    [' 5m ', 300 * S],
    ['0', 0],
    ['0s', 0],
  ])('reads %j', (text, value) => {
    expect(parseDuration(text)).toEqual({ value })
  })

  it.each(['soon', '1w', 'm5', '-5s', ''])('refuses %j and shows an example', (text) => {
    expect(parseDuration(text).error).toMatch(/like 30s, 5m, 1h30m or 7d/)
  })

  it('asks for the unit of a bare number', () => {
    expect(parseDuration('30').error).toBe('Add a unit, like 30s or 30m')
  })

  it('refuses more than NATS can hold', () => {
    expect(parseDuration('200000d').error).toBe('Enter 106751d or less')
  })
})

describe('durationText', () => {
  it.each([
    [0, '0'],
    [7 * 86_400 * S, '7d'],
    [5400 * S, '1h30m'],
    [30 * S, '30s'],
    [250_000_000, '250ms'],
    [1_500_000_000, '1s500ms'],
    [30, '30ns'],
    [365 * 86_400 * S, '365d'],
  ])('writes %j as %j, which reads back the same', (ns, text) => {
    expect(durationText(ns)).toBe(text)
    expect(parseDuration(text).value).toBe(ns)
  })
})

describe('parseTtl', () => {
  it('takes nothing for no TTL and at least a second otherwise', () => {
    expect(parseTtl(' ')).toEqual({ value: undefined })
    expect(parseTtl('1m')).toEqual({ value: 60 * S })
    expect(parseTtl('500ms').error).toBe('Enter 1s or more')
    expect(parseTtl('0').error).toBe('Enter 1s or more')
    expect(parseTtl('90').error).toMatch(/Add a unit/)
  })
})
