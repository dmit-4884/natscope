import { matchSubject, subjectsOverlap } from './subjectMatch'

export interface ResolvableMapping {
  id: string
  pattern: string
  createdAt: number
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
 * that sorts first, then the mapping created first.
 */
function compareMappings(a: ResolvableMapping, b: ResolvableMapping): number {
  return (
    patternSpecificity(b.pattern) - patternSpecificity(a.pattern) ||
    compareText(a.pattern, b.pattern) ||
    a.createdAt - b.createdAt ||
    compareText(a.id, b.id)
  )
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

/** The mapping with the same pattern that the server takes instead of this one, which it therefore never uses. */
export function shadowOf<T extends ResolvableMapping>(mapping: ResolvableMapping, mappings: readonly T[]): T | null {
  const same = mappings.filter((other) => other.id !== mapping.id && other.pattern === mapping.pattern)
  return same.find((other) => compareMappings(other, mapping) < 0) ?? null
}

/** The mappings as specific as this one that match some of its subjects: for those the order of the patterns decides. */
export function rivalsOf<T extends ResolvableMapping>(mapping: ResolvableMapping, mappings: readonly T[]): { mapping: T; wins: boolean }[] {
  return mappings
    .filter(
      (other) =>
        other.pattern !== mapping.pattern &&
        patternSpecificity(other.pattern) === patternSpecificity(mapping.pattern) &&
        subjectsOverlap(other.pattern, mapping.pattern),
    )
    .map((other) => ({ mapping: other, wins: compareMappings(other, mapping) < 0 }))
}
