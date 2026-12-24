import type { DecodeNotes } from '@/types/decode'
import type { MessageHeaders } from '@/types/messages'
import type { HeaderDraft } from '@/stores/drafts/messageParts'
import type { MessageDraft } from '@/stores/drafts/publishDraft'
import { decodeBase64ToText } from '@/utils/base64'
import { placeholdersIn } from '@/utils/helpers'
import { layOutJson, stringifyJson } from '@/utils/json'
import { rowsOfHeaders } from '@/utils/messageHeaders'
import { EXPECTED_STREAM_HEADER } from '@/components/streams/publish/expectedStream'
import { countWildcards, extractWildcardValues } from '@/components/streams/publish/subjectPatternUtils'
import { decodeLoss } from './decodeLoss'

/** What a publish form takes from a message to send it again. */
export interface ResendDraft extends Pick<MessageDraft, 'messageJson' | 'original' | 'literal' | 'leftOut'> {
  pattern: string
  wildcards: string[]
  headers: HeaderDraft[]
}

/** A whole message; a preview of one cannot be sent again. */
export interface ResendMessage {
  subject: string
  dataBase64: string
  /** The JSON of a Protobuf message; undefined when the payload did not decode. */
  decoded?: unknown
  /** The type was detected, and no mapping names it. */
  decodedAuto?: boolean
  decodeNotes?: DecodeNotes
  headers?: MessageHeaders
}

/** NATS writes these headers or acts on them: a copy would be taken for a duplicate, or replace what the stream holds. */
const isReserved = (name: string) => /^nats-/i.test(name)

const DETECTED = 'its Protobuf type was detected, and no mapping names it, so the edited JSON goes out as text'

/** The payload as a text to edit, and what a payload built from that text lacks. */
export function draftPayload(
  message: Pick<ResendMessage, 'dataBase64' | 'decoded' | 'decodedAuto' | 'decodeNotes'>,
): Pick<MessageDraft, 'messageJson' | 'original' | 'literal'> {
  const { text } = editablePayload(message)
  const loss = message.decoded === undefined ? undefined : message.decodedAuto ? DETECTED : decodeLoss(message.decodeNotes)?.what
  return {
    messageJson: text,
    original: { dataBase64: message.dataBase64, text, ...(loss ? { loss } : {}) },
    literal: placeholdersIn(text),
  }
}

/** The draft of a publish form that sends the message again. */
export function buildResendDraft(message: ResendMessage, resolvePattern: (subject: string) => string): ResendDraft {
  const pattern = resolvePattern(message.subject)
  const all = rowsOfHeaders(message.headers)
  const headers = all.filter(({ key }) => !isReserved(key))
  const payload = draftPayload(message)
  return {
    ...payload,
    pattern,
    wildcards: countWildcards(pattern) ? extractWildcardValues(pattern, message.subject) : [],
    headers,
    literal: placeholdersIn([payload.messageJson, message.subject, ...headers.map(({ value }) => value)].join('\n')),
    // The form names the stream it publishes to itself.
    leftOut: [...new Set(all.map(({ key }) => key).filter((key) => isReserved(key) && key !== EXPECTED_STREAM_HEADER))],
  }
}

/** The text a payload can be read and edited as; `binary` when it has none. */
export function editablePayload({ dataBase64, decoded }: Pick<ResendMessage, 'dataBase64' | 'decoded'>): { text: string; binary: boolean } {
  if (decoded !== undefined) return { text: stringifyJson(decoded, 2), binary: false }
  const text = decodeBase64ToText(dataBase64)
  if (text === null) return { text: '', binary: true }
  // Somebody has laid a text of several lines out already.
  if (text.includes('\n')) return { text, binary: false }
  try {
    return { text: layOutJson(text), binary: false }
  } catch {
    return { text, binary: false }
  }
}
