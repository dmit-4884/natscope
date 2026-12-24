/**
 * JSON as text: spaces and line breaks change, everything else stays as typed, such as the order of the keys, repeated keys
 * and the spelling of numbers. A `{{helper}}` may stand for a value or be a part of a string.
 */

const TOKEN = /"(?:[^"\\]|\\.)*"|\{\{[^{}]+\}\}|[{}[\],:]|[^\s{}[\],:"]+/g
const HELPER = /^\{\{[^{}]+\}\}$/

/** The parts of the text, or null when it is no JSON even with a value for every helper. */
function tokensOf(text: string): string[] | null {
  const tokens = text.match(TOKEN) ?? []
  try {
    JSON.parse(text.replace(TOKEN, (token) => (HELPER.test(token) ? '0' : token)))
    return tokens
  } catch {
    return null
  }
}

export const isJsonText = (text: string): boolean => tokensOf(text) !== null

/** Replaces the helpers of a JSON text: those that stand for a value, and those inside a string. */
export function replaceInJson(text: string, value: (helper: string) => string, inString: (text: string) => string): string {
  return text.replace(TOKEN, (token) => (HELPER.test(token) ? value(token) : token.startsWith('"') ? inString(token) : token))
}

export function minifyJsonText(text: string): string | null {
  return tokensOf(text)?.join('') ?? null
}

export function formatJsonText(text: string, indent = 2): string | null {
  const tokens = tokensOf(text)
  if (!tokens) return null
  let depth = 0
  let out = ''
  const newLine = () => `\n${' '.repeat(indent * depth)}`
  tokens.forEach((token, i) => {
    const previous = tokens[i - 1]
    if (token === '}' || token === ']') {
      depth--
      out += previous === '{' || previous === '[' ? token : newLine() + token
      return
    }
    if (previous === '{' || previous === '[' || previous === ',') out += newLine()
    out += token === ':' ? ': ' : token
    if (token === '{' || token === '[') depth++
  })
  return out
}

/** Where a cursor belongs after the text got other spaces: behind the same character. */
export function samePlace(before: string, position: number, after: string): number {
  let ahead = before.slice(0, position).replace(/\s/g, '').length
  if (ahead === 0) return 0
  for (let i = 0; i < after.length; i++) {
    if (!/\s/.test(after[i]) && --ahead === 0) return i + 1
  }
  return after.length
}
