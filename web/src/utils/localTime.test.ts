import { describe, it, expect } from 'vitest'
import { minutesAgoLocal, parseLocalTime, repeatedTimeNote, skippedTimeError, toLocalInput } from './localTime'

describe('parseLocalTime', () => {
  it('returns null for empty input', () => {
    expect(parseLocalTime(null)).toBeNull()
    expect(parseLocalTime(undefined)).toBeNull()
    expect(parseLocalTime('')).toBeNull()
  })

  it('returns null for unparseable input', () => {
    expect(parseLocalTime('not-a-date')).toBeNull()
  })

  it('parses a local datetime-local string to epoch ms', () => {
    // Interpreted as local time → compare against a local Date built the same way.
    const ms = parseLocalTime('2026-06-12T14:32')
    expect(ms).toBe(new Date(2026, 5, 12, 14, 32).getTime())
  })

  it('is the inverse of toLocalInput (to the minute)', () => {
    const d = new Date(2026, 0, 2, 9, 5)
    const str = toLocalInput(d)
    expect(str).toBe('2026-01-02T09:05')
    expect(parseLocalTime(str)).toBe(d.getTime())
  })
})

describe('toLocalInput', () => {
  it('zero-pads month, day, hour and minute', () => {
    expect(toLocalInput(new Date(2026, 2, 4, 7, 9))).toBe('2026-03-04T07:09')
  })
})

describe('minutesAgoLocal', () => {
  it('subtracts the given minutes from the reference time', () => {
    const now = new Date(2026, 5, 12, 15, 0)
    expect(minutesAgoLocal(60, now)).toBe('2026-06-12T14:00')
    expect(minutesAgoLocal(24 * 60, now)).toBe('2026-06-11T15:00')
  })
})

// e2e/clock-change.spec.ts covers the nights the clocks change: the time zone of these tests has none.
describe('skippedTimeError and repeatedTimeNote', () => {
  it('say nothing about an ordinary time', () => {
    expect(skippedTimeError('2027-03-28T02:30')).toBeUndefined()
    expect(skippedTimeError('')).toBeUndefined()
    expect(repeatedTimeNote(parseLocalTime('2027-10-31T02:30'))).toBeUndefined()
    expect(repeatedTimeNote(null)).toBeUndefined()
  })
})
