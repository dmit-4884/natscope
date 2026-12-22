import { matchSubject } from '@/shared/domain/subjectMatch'
import type { FilterValues } from '@/types/messages'
import { decodeBase64ToUtf8 } from '@/utils/base64'
import { stringifyJson } from '@/utils/json'
import { headerCondition } from '../searchQuery'

/** What a live message must have to be checked against the filters. */
export interface FilterableMessage {
  subject: string
  data_base64: string
  headers?: Record<string, string>
  decoded?: unknown
}

export interface LiveFilter {
  accepts: (message: FilterableMessage) => boolean
  /** Why the filters cannot be used; nothing passes then. */
  error: string | null
}

/** The leading flags of RE2, such as (?i), which JavaScript takes as an argument. */
const INLINE_FLAGS = /^\(\?([ims]+)\)/

function toRegExp(source: string): RegExp {
  const flags = INLINE_FLAGS.exec(source)
  return new RegExp(flags ? source.slice(flags[0].length) : source, flags?.[1])
}

function payloadParts(message: FilterableMessage): string[] {
  const { decoded } = message
  const raw = decodeBase64ToUtf8(message.data_base64)
  if (decoded === undefined || decoded === null) return [raw]
  return [raw, typeof decoded === 'string' ? decoded : stringifyJson(decoded)]
}

/** The filters that apply to messages as they arrive: subject, payload and header. The others pick a place in the history. */
export function toLiveFilter(filters: FilterValues): LiveFilter {
  const checks: LiveFilter['accepts'][] = []

  const subject = filters.subject.trim()
  if (/[*>]/.test(subject)) checks.push((m) => matchSubject(m.subject, subject))
  else if (subject) checks.push((m) => m.subject.toLowerCase().includes(subject.toLowerCase()))

  const header = headerCondition(filters.header)
  if (header) {
    const name = header.name.toLowerCase()
    checks.push((m) =>
      Object.entries(m.headers ?? {}).some(([key, value]) => key.toLowerCase() === name && (header.value === undefined || value === header.value)),
    )
  }

  if (filters.contentFilter.trim()) {
    if (filters.contentRegex) {
      try {
        const pattern = toRegExp(filters.contentFilter)
        checks.push((m) => payloadParts(m).some((part) => pattern.test(part)))
      } catch (error) {
        return { accepts: () => false, error: `The live view cannot use this expression: ${(error as Error).message}` }
      }
    } else {
      const text = filters.contentFilter.trim().toLowerCase()
      checks.push((m) => payloadParts(m).some((part) => part.toLowerCase().includes(text)))
    }
  }

  return { accepts: (message) => checks.every((check) => check(message)), error: null }
}
