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
  headers?: Record<string, string>
  decoded?: unknown
  decodedType?: string
  decodeError?: string
  decodedUnknownFields?: number
  decodedValidBytes?: number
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
