import { matchSubject } from '@/shared/domain/subjectMatch'
import { decodeBase64ToUtf8 } from '@/utils/base64'
import { payloadTextMatcher } from '@/utils/payloadText'
import { isGap, type FeedRow, type LiveMessage } from '@/contexts/live'

export const SUBJECT_PRESETS = [
  { subject: '>', label: 'All messages' },
  { subject: '$JS.EVENT.ADVISORY.>', label: 'JetStream advisories' },
  { subject: '$JS.EVENT.>', label: 'All JetStream events' },
] as const

function commonSubjectError(trimmed: string): string | null {
  if (!trimmed) return 'Enter a subject'
  if (/\s/.test(trimmed)) return 'A subject cannot contain spaces'
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return 'A subject cannot contain control characters'
  if (trimmed.split('.').some((t) => t === '')) return 'A subject cannot have empty tokens'
  return null
}

export function subscribeSubjectError(subject: string): string | null {
  const trimmed = subject.trim()
  const common = commonSubjectError(trimmed)
  if (common) return common
  const tokens = trimmed.split('.')
  if (tokens.some((t) => t.length > 1 && /[*>]/.test(t))) return 'Wildcards must fill a whole token, like orders.* or orders.>'
  if (tokens.slice(0, -1).includes('>')) return '> must be the last token'
  return null
}

export function publishSubjectError(subject: string): string | null {
  const trimmed = subject.trim()
  const common = commonSubjectError(trimmed)
  if (common) return common
  if (trimmed.split('.').some((t) => t === '*' || t === '>')) return 'Publish to a literal subject, without * or > wildcards'
  return null
}

const payloadTexts = new WeakMap<LiveMessage, string>()

function payloadText(message: LiveMessage): string {
  let text = payloadTexts.get(message)
  if (text === undefined) {
    try {
      text = decodeBase64ToUtf8(message.data_base64)
    } catch {
      text = ''
    }
    if (message.decoded !== undefined && message.decoded !== null) {
      const decoded = typeof message.decoded === 'string' ? message.decoded : JSON.stringify(message.decoded)
      text = `${text}\n${decoded}`
    }
    payloadTexts.set(message, text)
  }
  return text
}

/** The received messages that match. The gaps say nothing among a part of the messages, so they are left out. */
export function filterReceived(
  rows: FeedRow[],
  query: string,
  subject?: string | null,
  muted: string[] = [],
): FeedRow[] {
  const q = query.trim().toLowerCase()
  const inPayload = payloadTextMatcher(q)
  if (!q && !subject && muted.length === 0) return rows
  return rows.filter((m) => {
    if (isGap(m)) return false
    if (subject && m.subject !== subject) return false
    if (muted.some((pattern) => matchSubject(m.subject, pattern))) return false
    if (!q) return true
    return m.subject.toLowerCase().includes(q) || inPayload(payloadText(m))
  })
}
