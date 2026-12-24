import type { DecodeNotes } from './decode'

/** Every value of each message header, in the order the server lists them: sorted by name. */
export type MessageHeaders = Record<string, string[]>

/** Selected-message shape for the messages UI and messagesViewStore. */
export interface SelectedMessage {
  id: string
  sequence?: number
  /** The digits of a sequence above Number.MAX_SAFE_INTEGER, which `sequence` holds rounded. */
  exact_sequence?: string
  subject: string
  timestamp: number
  data_base64: string
  data_size: number
  content_type?: 'json' | 'text' | 'binary'
  headers?: MessageHeaders
  decoded?: unknown
  decodedType?: string
  decodeError?: string
  decodeNotes?: DecodeNotes
  decodedAuto?: boolean
  decodedSourceId?: string
  isLive?: boolean
  /** Preview truncation flag; drives the "Load full payload" affordance. */
  truncated?: boolean
  reply?: string
}

/** Tells the list that a message is gone from the stream. */
export interface DeletedMessage {
  connectionId: string
  streamName: string
  sequence: number
}

export interface FilterValues {
  subject: string
  startSequence: number | null
  startDate: string | null
  contentFilter: string
  contentRegex: boolean
  header: string
  stopSequence: number | null
  stopDate: string | null
}
