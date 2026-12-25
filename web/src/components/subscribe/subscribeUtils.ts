import { matchSubject } from '@/shared/domain/subjectMatch'
import { decodeBase64ToUtf8 } from '@/utils/base64'
import { payloadTextMatcher } from '@/utils/payloadText'
import { isGap, type FeedRow, type LiveMessage } from '@/contexts/live'

export const SUBJECT_PRESETS = [
  { subject: '>', label: 'All messages' },
  { subject: '$JS.EVENT.ADVISORY.>', label: 'JetStream advisories' },
  { subject: '$JS.EVENT.>', label: 'All JetStream events' },
] as const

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
