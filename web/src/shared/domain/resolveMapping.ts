import { matchSubject } from './subjectMatch'

export interface ResolvableMapping {
  id: string
  pattern: string
  createdAt: number
}

function isWildcard(token: string): boolean {
  return token === '*' || token === '>'
}

function patternSpecificity(pattern: string): number {
  let score = 0
  for (const token of pattern.split('.')) {
    if (token === '>') score -= 5
    else if (token === '*') score += 1
    else score += 10
  }
  return score
}

function compareText(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/**
 * The order in which the server tries mappings that match one subject: the more specific pattern first, then the pattern
 * that sorts first. Of equal patterns, the newest literal one or the oldest wildcard one wins, and ids break the tie.
 */
function compareMappings(a: ResolvableMapping, b: ResolvableMapping): number {
  const byPattern = patternSpecificity(b.pattern) - patternSpecificity(a.pattern) || compareText(a.pattern, b.pattern)
  if (byPattern) return byPattern
  const byAge = a.createdAt - b.createdAt || compareText(a.id, b.id)
  return a.pattern.split('.').some(isWildcard) ? byAge : -byAge
}

/** The mapping the server uses for the subject, or null. */
export function resolveMapping<T extends ResolvableMapping>(subject: string, mappings: readonly T[]): T | null {
  let best: T | null = null
  for (const mapping of mappings) {
    if (!matchSubject(subject, mapping.pattern)) continue
    if (!best || compareMappings(mapping, best) < 0) best = mapping
  }
  return best
}
