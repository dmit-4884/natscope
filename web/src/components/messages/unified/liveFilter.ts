import type { MessageHeaders } from '@/types/messages'
import { matchSubject } from '@/shared/domain/subjectMatch'
import type { FilterValues } from '@/types/messages'
import { decodeBase64ToUtf8 } from '@/utils/base64'
import { stringifyJson } from '@/utils/json'
import { payloadTextMatcher } from '@/utils/payloadText'
import { headerCondition } from '../searchQuery'
import type { RegexCompiler } from './regexEngine'

/** What a live message must have to be checked against the filters. */
export interface FilterableMessage {
  subject: string
  data_base64: string
  headers?: MessageHeaders
  decoded?: unknown
}

export interface LiveFilter {
  accepts: (message: FilterableMessage) => boolean
  /** Why the filters cannot be used; nothing passes then. */
  error: string | null
}

function payloadParts(message: FilterableMessage): string[] {
  const { decoded } = message
  const raw = decodeBase64ToUtf8(message.data_base64)
  if (decoded === undefined || decoded === null) return [raw]
  return [raw, typeof decoded === 'string' ? decoded : stringifyJson(decoded)]
}

export function usesRegex(filters: FilterValues): boolean {
  return filters.contentRegex && filters.contentFilter.trim() !== ''
}

/**
 * The filters that apply to messages as they arrive: subject, payload and header. The others pick a place in the history.
 * Without `compile` a regular expression lets every message through, until it can be checked.
 */
export function toLiveFilter(filters: FilterValues, compile: RegexCompiler | null): LiveFilter {
  const checks: LiveFilter['accepts'][] = []

  const subject = filters.subject.trim()
  if (/[*>]/.test(subject)) checks.push((m) => matchSubject(m.subject, subject))
  else if (subject) checks.push((m) => m.subject.toLowerCase().includes(subject.toLowerCase()))

  const header = headerCondition(filters.header)
  if (header) {
    const name = header.name.toLowerCase()
    checks.push((m) =>
      Object.entries(m.headers ?? {}).some(
        ([key, values]) =>
          key.toLowerCase() === name && (header.value === undefined || values.includes(header.value) || values.join(', ') === header.value),
      ),
    )
  }

  if (usesRegex(filters)) {
    try {
      const matches = compile?.(filters.contentFilter)
      if (matches) checks.push((m) => payloadParts(m).some(matches))
    } catch (error) {
      return { accepts: () => false, error: `The live view cannot use this expression: ${(error as Error).message}` }
    }
  } else if (filters.contentFilter.trim()) {
    const matches = payloadTextMatcher(filters.contentFilter)
    checks.push((m) => payloadParts(m).some(matches))
  }

  // The list asks again about every message it holds whenever one arrives.
  const verdicts = new WeakMap<FilterableMessage, boolean>()
  const accepts = (message: FilterableMessage) => {
    let verdict = verdicts.get(message)
    if (verdict === undefined) {
      verdict = checks.every((check) => check(message))
      verdicts.set(message, verdict)
    }
    return verdict
  }
  return { accepts, error: null }
}
