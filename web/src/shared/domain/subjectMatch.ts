export function matchSubject(subject: string, pattern: string): boolean {
  const subjectParts = subject.split('.')
  const patternParts = pattern.split('.')

  let si = 0
  let pi = 0

  while (si < subjectParts.length && pi < patternParts.length) {
    const patternPart = patternParts[pi]

    if (patternPart === '>') return true

    if (patternPart === '*') {
      si++
      pi++
      continue
    }

    if (subjectParts[si] !== patternPart) return false

    si++
    pi++
  }

  return si === subjectParts.length && pi === patternParts.length
}

/** Whether some subject matches both patterns. */
export function subjectsOverlap(a: string, b: string): boolean {
  const left = a.split('.')
  const right = b.split('.')
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] === '>' || right[i] === '>') return true
    if (left[i] !== '*' && right[i] !== '*' && left[i] !== right[i]) return false
  }
  return left.length === right.length
}

export function coversSubject(filter: string, pattern: string): boolean {
  const filterParts = filter.split('.')
  const patternParts = pattern.split('.')

  for (let i = 0; i < filterParts.length; i++) {
    const filterPart = filterParts[i]
    if (filterPart === '>') return i < patternParts.length
    if (i >= patternParts.length || patternParts[i] === '>') return false
    if (filterPart !== '*' && filterPart !== patternParts[i]) return false
  }

  return filterParts.length === patternParts.length
}

const UUID_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NUMERIC_TOKEN = /^\d+$/
const MIN_ID_TOKEN = 8

/** The pattern a subject belongs to: "*" stands for its numbers, UUIDs and long tokens with a digit. */
export function subjectPattern(subject: string): string {
  const isId = (token: string) => NUMERIC_TOKEN.test(token) || UUID_TOKEN.test(token) || (token.length >= MIN_ID_TOKEN && /\d/.test(token))
  return subject
    .split('.')
    .map((token) => (isId(token) ? '*' : token))
    .join('.')
}
