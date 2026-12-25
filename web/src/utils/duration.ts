import type { Parsed } from './numbers'

/** The durations of NATS are in nanoseconds. */
export const NS_PER_MS = 1_000_000
export const NS_PER_SECOND = 1_000 * NS_PER_MS
export const NS_PER_MINUTE = 60 * NS_PER_SECOND

const UNITS = [
  ['d', 86_400_000_000_000],
  ['h', 3_600_000_000_000],
  ['m', NS_PER_MINUTE],
  ['s', NS_PER_SECOND],
  ['ms', NS_PER_MS],
  ['us', 1_000],
  ['ns', 1],
] as const

const UNIT_NS: Record<string, number> = { ...Object.fromEntries(UNITS), µs: 1_000 }
const DURATION = /^(?:\d+(?:\.\d+)?(?:ms|us|µs|ns|d|h|m|s)\s*)+$/
const PART = /(\d+(?:\.\d+)?)(ms|us|µs|ns|d|h|m|s)/g
/** What the 64-bit nanoseconds of NATS hold, in whole days. */
const MAX_DAYS = 106_751

export const DURATION_HINT = 'Use a duration like 30s, 5m, 1h30m or 7d'

/** Text like 30s or 1h30m as nanoseconds. A bare 0 is the only number that needs no unit. */
export function parseDuration(text: string): Parsed<number> {
  const value = text.trim()
  if (value === '0') return { value: 0 }
  if (/^\d+(?:\.\d+)?$/.test(value)) return { error: `Add a unit, like ${value}s or ${value}m` }
  if (!DURATION.test(value)) return { error: DURATION_HINT }
  let ns = 0
  for (const [, amount, unit] of value.matchAll(PART)) ns += Number(amount) * UNIT_NS[unit]
  if (ns > MAX_DAYS * UNIT_NS.d) return { error: `Enter ${MAX_DAYS}d or less` }
  return { value: Math.round(ns) }
}

/** The life of one message or key: at least a second, or no text for none of its own. */
export function parseTtl(text: string): Parsed<number | undefined> {
  if (text.trim() === '') return { value: undefined }
  const parsed = parseDuration(text)
  return parsed.error === undefined && parsed.value < NS_PER_SECOND ? { error: 'Enter 1s or more' } : parsed
}

/** Nanoseconds as text that parseDuration reads back to the same value, like 7d, 1h30m or 250ms. */
export function durationText(ns: number): string {
  let rest = Math.abs(ns)
  let text = ns < 0 ? '-' : ''
  for (const [unit, size] of UNITS) {
    const count = Math.floor(rest / size)
    if (count === 0) continue
    text += `${count}${unit}`
    rest -= count * size
  }
  return text || '0'
}

/** Nanoseconds as Go reads them, such as 36h0m1s: Go has no days. */
export function goDuration(ns: number): string {
  const hours = Math.floor(ns / UNIT_NS.h)
  const rest = ns - hours * UNIT_NS.h
  return `${hours ? `${hours}h` : ''}${rest || !hours ? durationText(rest) : ''}`
}
