import { matchSubject, subjectsOverlap } from '@/shared/domain/subjectMatch'
import { validateLiteralSubject } from '@/shared/domain/subjectRules'
import { processHelpers } from '@/utils/helpers'

export interface PatternSegment {
  type: 'static' | 'wildcard'
  /** The text of a static segment, `*` or `>` for a wildcard. */
  value: string
  index?: number
}

export function hasWildcards(pattern: string): boolean {
  return pattern.includes('*') || pattern.includes('>')
}

export function parsePattern(pattern: string): PatternSegment[] {
  const parts = pattern.split('.')
  const segments: PatternSegment[] = []
  let wildcardIndex = 0

  parts.forEach((part, i) => {
    if (part === '*' || part === '>') {
      segments.push({ type: 'wildcard', value: part, index: wildcardIndex++ })
    } else {
      segments.push({ type: 'static', value: part })
    }
    if (i < parts.length - 1) {
      segments.push({ type: 'static', value: '.' })
    }
  })

  return segments
}

export function buildSubject(pattern: string, wildcardValues: string[]): string {
  const parts = pattern.split('.')
  let wildcardIndex = 0
  return parts
    .map((part) => {
      if (part === '*' || part === '>') {
        return wildcardValues[wildcardIndex++] || part
      }
      return part
    })
    .join('.')
}

/** The values for the wildcards when `text` is a whole subject of the pattern instead of a part of one, or null. */
export function valuesOfWholeSubject(pattern: string, text: string): string[] | null {
  const subject = text.trim()
  const hasStaticStart = !['*', '>'].includes(pattern.split('.')[0])
  return hasStaticStart && subject.includes('.') && matchSubject(subject, pattern) ? extractWildcardValues(pattern, subject) : null
}

export function countWildcards(pattern: string): number {
  return pattern.split('.').filter((p) => p === '*' || p === '>').length
}

/** Why a value cannot fill its wildcard, or null. `*` takes one token and `>` one or more, counted with the {{helpers}} filled in. */
export function wildcardValueError(wildcard: string, value: string): string | null {
  if (!value.trim()) return null
  const filled = processHelpers(value)
  const error = validateLiteralSubject(filled)
  if (error) return error
  const tokens = filled.split('.').length
  return wildcard === '*' && tokens > 1 ? `* takes one token, and ${filled} has ${tokens}` : null
}

/** Whether every wildcard has a value that fits it. */
export function wildcardValuesFit(pattern: string, wildcardValues: string[]): boolean {
  const wildcards = pattern.split('.').filter((part) => part === '*' || part === '>')
  return wildcards.every((wildcard, i) => wildcardValueError(wildcard, wildcardValues[i] ?? '') === null)
}

const SHOWN_SUBJECTS = 3

function notTaken(subject: string, streamSubjects: string[]): string {
  if (streamSubjects.length === 0) return 'This stream has no subjects of its own, so nothing can be published to it'
  const shown = streamSubjects.slice(0, SHOWN_SUBJECTS).join(', ')
  const more = streamSubjects.length - SHOWN_SUBJECTS
  return `This stream does not take ${subject}. It takes ${shown}${more > 0 ? ` and ${more} more` : ''}`
}

/** Why a stream with these subjects takes nothing the pattern could become, or null; `undefined` subjects are not known yet. */
export function streamPatternError(pattern: string, streamSubjects: string[] | undefined): string | null {
  if (!streamSubjects || streamSubjects.some((taken) => subjectsOverlap(pattern, taken))) return null
  return notTaken(pattern, streamSubjects)
}

/** Why a stream with these subjects cannot take a message on the subject, or null. The {{helpers}} count as filled in. */
export function streamSubjectError(subject: string, streamSubjects: string[] | undefined): string | null {
  const filled = processHelpers(subject)
  if (!filled.trim()) return 'Enter a subject'
  const error = validateLiteralSubject(filled)
  if (error) return error
  if (!streamSubjects || streamSubjects.some((taken) => matchSubject(filled, taken))) return null
  return notTaken(filled, streamSubjects)
}

/**
 * Inverse of `buildSubject`: recover wildcard slot values from a concrete
 * subject.
 * `*` captures one token, `>` captures the rest (dot-joined); unmatched slots
 * stay empty.
 */
export function extractWildcardValues(pattern: string, subject: string): string[] {
  const patternParts = pattern.split('.')
  const subjectParts = subject.split('.')
  const values: string[] = []

  for (let i = 0; i < patternParts.length; i++) {
    const p = patternParts[i]
    if (p === '>') {
      values.push(subjectParts.length > i ? subjectParts.slice(i).join('.') : '')
      return values
    }
    if (p === '*') {
      values.push(subjectParts[i] ?? '')
    } else if (subjectParts[i] !== p) {
      // Static mismatch: subject wasn't built from this pattern; keep captured,
      // blank the rest.
      const remaining = patternParts.slice(i + 1).filter((t) => t === '*' || t === '>').length
      for (let j = 0; j < remaining; j++) values.push('')
      return values
    }
  }
  return values
}
