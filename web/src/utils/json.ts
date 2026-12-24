import { toInt } from './numbers'

/** A JSON number a JavaScript number cannot hold exactly, such as a 64-bit ID; keeps the digits as written. */
export class ExactNumber {
  constructor(readonly text: string) {}

  toString(): string {
    return this.text
  }

  /** Plain JSON.stringify gets the nearest number; stringifyJson writes the exact digits. */
  toJSON(): number {
    return Number(this.text)
  }
}

const TOKEN = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g
/** Numbers shorter than this always survive a round trip, so most payloads skip the slow path. */
const MAYBE_INEXACT = /[\d.]{16}|\d[eE][+-]?\d{3}/
const MARK_CHAR = '\uE000'

/** A prefix that no string of the JSON text starts with, whether the text spells its characters out or escapes them. */
function freeMark(text: string): string {
  let longest = 0
  for (const [run] of text.matchAll(/(?:\uE000|\\ue000)+/gi)) {
    longest = Math.max(longest, run.match(/\uE000|\\ue000/gi)?.length ?? 0)
  }
  return MARK_CHAR.repeat(longest + 1)
}

/** Digits and exponent without insignificant zeros, so 1.50e1 and 15 compare equal. */
function canonical(number: string): string {
  const [, sign, whole, fraction = '', exponent = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(number) ?? []
  if (whole === undefined) return number
  const digits = (whole + fraction).replace(/^0+/, '')
  const significant = digits.replace(/0+$/, '')
  if (!significant) return '0'
  return `${sign}${significant}e${Number(exponent) - fraction.length + digits.length - significant.length}`
}

const isExact = (token: string) => canonical(token) === canonical(String(Number(token)))

/** JSON.parse that returns an ExactNumber where a plain number would lose digits. */
export function parseJson(text: string): unknown {
  if (!MAYBE_INEXACT.test(text)) return JSON.parse(text)
  const mark = freeMark(text)
  const exact: ExactNumber[] = []
  const marked = text.replace(TOKEN, (token) => {
    if (token.startsWith('"') || isExact(token)) return token
    return `"${mark}${exact.push(new ExactNumber(token)) - 1}"`
  })
  if (exact.length === 0) return JSON.parse(text)
  return JSON.parse(marked, (_key, value: unknown) =>
    typeof value === 'string' && value.startsWith(mark) ? exact[Number(value.slice(mark.length))] : value,
  )
}

/** The digits of a value JSON.stringify would round or refuse. */
function exactDigits(value: unknown): string | null {
  if (typeof value === 'bigint') return value.toString()
  return value instanceof ExactNumber ? value.text : null
}

/** JSON.stringify that writes every ExactNumber and bigint with its digits. */
export function stringifyJson(value: unknown, indent?: number): string {
  const exact: string[] = []
  const rounded = JSON.stringify(
    value,
    function (this: Record<string, unknown>, key, plain: unknown) {
      const digits = exactDigits(this[key])
      if (digits === null) return plain
      exact.push(digits)
      return 0
    },
    indent,
  )
  if (exact.length === 0) return rounded
  const mark = freeMark(rounded)
  let next = 0
  const marked = JSON.stringify(
    value,
    function (this: Record<string, unknown>, key, plain: unknown) {
      return exactDigits(this[key]) === null ? plain : `${mark}${next++}`
    },
    indent,
  )
  return marked.replace(new RegExp(`"${mark}(\\d+)"`, 'g'), (_match, index: string) => exact[Number(index)])
}

/** Drops the insignificant whitespace and leaves everything else as typed; throws on invalid JSON. */
export function minifyJson(text: string): string {
  JSON.parse(text)
  return text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (token) => (token.startsWith('"') ? token : ''))
}

const LAYOUT_TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g

/**
 * Lays JSON out on lines without changing a value: numbers keep their digits, keys their order and repeats. Throws on
 * invalid JSON.
 */
export function layOutJson(text: string, indent = 2): string {
  JSON.parse(text)
  const tokens = text.match(LAYOUT_TOKEN) ?? []
  let out = ''
  let depth = 0
  const line = () => `\n${' '.repeat(indent * depth)}`
  tokens.forEach((token, i) => {
    if (token === '{' || token === '[') {
      depth++
      const next = tokens[i + 1]
      out += token + (next === '}' || next === ']' ? '' : line())
    } else if (token === '}' || token === ']') {
      depth--
      const previous = tokens[i - 1]
      out += (previous === '{' || previous === '[' ? '' : line()) + token
    } else if (token === ',') out += token + line()
    else out += token === ':' ? ': ' : token
  })
  return out
}

/** JSON.parse that returns a bigint for a whole number above 2^53. */
export function parseIntJson(text: string): unknown {
  return withBigints(parseJson(text))
}

function withBigints(value: unknown): unknown {
  if (value instanceof ExactNumber) return /^-?\d+$/.test(value.text) ? toInt(BigInt(value.text)) : Number(value.text)
  if (Array.isArray(value)) return value.map(withBigints)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, withBigints(field)]))
}
