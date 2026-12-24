/** A whole number of any size: a bigint above 2^53 only, where a number would lose digits. */
export type Int = number | bigint

export const INT32_MIN = -2147483648
export const INT32_MAX = 2147483647
export const INT64_MIN = -(2n ** 63n)
export const INT64_MAX = 2n ** 63n - 1n
export const UINT64_MAX = 2n ** 64n - 1n

export function toInt(value: bigint): Int {
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : value
}

export type Parsed<T> = { value: T; error?: undefined } | { value?: undefined; error: string }

const PLAIN = /^[+-]?\d+$/
/** One kind of separator, and only between groups of three. */
const GROUPED = /^[+-]?\d{1,3}(?:([, '_\u00a0\u2009\u202f])\d{3})(?:\1\d{3})*$/
const EXPONENT = /^([+-]?\d+)(?:\.(\d+))?[eE]\+?(\d{1,2})$/

/** Any whole number, however long; null for other text. */
export function readWhole(text: string): bigint | null {
  if (PLAIN.test(text)) return BigInt(text.replace(/^\+/, ''))
  if (GROUPED.test(text)) return BigInt(text.replace(/[^\d-]/g, ''))
  const [, whole, fraction = '', exponent] = EXPONENT.exec(text) ?? []
  if (whole === undefined) return null
  const zeros = Number(exponent) - fraction.length
  return zeros < 0 ? null : BigInt((whole + fraction).replace(/^\+/, '')) * 10n ** BigInt(zeros)
}

/** Reads the whole text as one whole number: 1000000, 1,000,000 and 1e6 are the same; 1.5 and 12abc are errors. */
export function parseWhole(text: string, { min, max }: { min: Int; max: Int }): Parsed<Int> {
  const value = readWhole(text.trim())
  if (value === null) return { error: 'Enter a whole number, like 1000000, 1,000,000 or 1e6' }
  if (value < min) return { error: `Enter ${min.toLocaleString('en-US')} or more` }
  if (value > max) return { error: `Enter ${max.toLocaleString('en-US')} or less` }
  return { value: toInt(value) }
}
