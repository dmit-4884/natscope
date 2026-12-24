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

/** The label of a one-line preview that does not tell the whole payload, with the reasons; null when it does. */
export function decodeMark(msg: {
  decodeNotes?: DecodeNotes
  decodeError?: string
  decoded?: unknown
  data_size: number
}): { label: string; details: string; warning: boolean } | null {
  const { decodeNotes: notes, decodeError, decoded } = msg
  const problems = decodeProblems({ decode_notes: notes, decode_error: decodeError })
  const details = problems.join('\n')
  if (decoded === undefined || decoded === null) return decodeError ? { label: 'not decoded', details, warning: true } : null
  if (notes && notes.status !== 'complete') {
    return { label: 'partly decoded', details, warning: !decodeLoss(notes)?.onlyUnknown }
  }
  if (problems.length > 0) return { label: 'partly decoded', details, warning: true }
  if (notes && msg.data_size === 0) {
    return { label: 'empty payload', details: 'The payload holds no field, so every field shows its default value.', warning: false }
  }
  return null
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
