import type { DecodeNotes } from '@/types/decode'
import type { Message } from '@/types/nats'
import { formatBytes } from '@/utils/formatters'
import { plural } from '@/utils/plural'

export interface DecodeLoss {
  /** What a message built from the decoded JSON would lack, as the end of a sentence that starts with the payload. */
  what: string
  /** Everything else survives: the JSON only lacks fields the schema does not know. */
  onlyUnknown: boolean
}

/** What gets lost when a payload is built again from its decoded JSON; null when the JSON tells all of it. */
export function decodeLoss(notes: DecodeNotes | undefined): DecodeLoss | null {
  if (notes?.status !== 'partial') return null
  const { issues, issueCount, validBytes } = notes
  const unread = issues.find((i) => i.kind !== 'unknown_field')
  if (unread) return { what: `${unread.path || 'a value'} did not decode: ${unread.detail}`, onlyUnknown: false }
  if (issueCount > 0) return { what: `it holds ${plural(issueCount, 'field')} the schema does not know`, onlyUnknown: true }
  return { what: `only its first ${formatBytes(validBytes)} decoded`, onlyUnknown: false }
}

/** Everything the decoded form of a message lacks, one line each; empty when it tells the whole payload. */
export function decodeProblems(msg: Pick<Message, 'decode_notes' | 'decode_error'>): string[] {
  const problems = msg.decode_error ? [msg.decode_error] : []
  const { issues = [], issueCount = 0 } = msg.decode_notes ?? {}
  for (const { kind, path, number, wireType, detail } of issues) {
    problems.push(
      kind === 'unknown_field'
        ? `${path ? `${path}: ` : ''}field ${number} (${wireType}) is not in the schema`
        : `${path || 'value'}: ${detail}`,
    )
  }
  if (issueCount > issues.length) problems.push(`and ${issueCount - issues.length} more`)
  return problems
}
