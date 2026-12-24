import type { DecodeNotes } from '@/types/decode'
import type { MessageHeaders } from '@/types/messages'
import type { Message } from '@/types/nats'
import { decodeBase64ToUtf8 } from '@/utils/base64'
import { parseJson, stringifyJson } from '@/utils/json'

/**
 * Short preview of a base64 payload: tries JSON, then raw text, then
 * "[binary]".
 */
export function getPayloadPreview(dataBase64: string, maxLength = 50): string {
  try {
    const decoded = decodeBase64ToUtf8(dataBase64)
    try {
      const str = stringifyJson(parseJson(decoded))
      return str.length > maxLength ? str.slice(0, maxLength) + '...' : str
    } catch {
      const text = decoded.slice(0, maxLength)
      return text.length < decoded.length ? text + '...' : text
    }
  } catch {
    return '[binary]'
  }
}

export const LIVE_MESSAGE_LIMITS = [25, 50, 100, 250, 500, 1000] as const
export type LiveMessageLimit = (typeof LIVE_MESSAGE_LIMITS)[number]

/** Internal shape used by the live list (same as the adapter output + id). */
export interface LiveMessage {
  id: string
  stream_name: string
  subject: string
  sequence?: number
  exact_sequence?: string
  timestamp: number
  data_base64: string
  data_size: number
  content_type?: 'json' | 'text' | 'binary'
  headers?: MessageHeaders
  decoded?: unknown
  decodedType?: string
  decodedAuto?: boolean
  decodedSourceId?: string
  decodeError?: string
  decodeNotes?: DecodeNotes
  truncated?: boolean
  reply?: string
}

export function liveToMessage(m: LiveMessage): Message {
  return {
    sequence: m.sequence ?? 0,
    exact_sequence: m.exact_sequence,
    subject: m.subject,
    timestamp: m.timestamp,
    data_base64: m.data_base64,
    data_size: m.data_size,
    content_type: m.content_type ?? 'binary',
    headers: m.headers,
    decoded: m.decoded as Message['decoded'],
    decoded_type: m.decodedType,
    decoded_auto: m.decodedAuto,
    decoded_source_id: m.decodedSourceId,
    decode_error: m.decodeError,
    decode_notes: m.decodeNotes,
  }
}

/**
 * Structural guard for the export path — checks the fields ExportDialog's
 * formatMessage/serializeMessages actually read (subject, data_base64,
 * timestamp, sequence, headers). Malformed entries are dropped instead of
 * exported with undefined/garbage values.
 */
export function isExportableMessage(msg: unknown): msg is Message {
  if (!msg || typeof msg !== 'object') return false
  const m = msg as Record<string, unknown>
  return (
    typeof m.subject === 'string' &&
    typeof m.data_base64 === 'string' &&
    typeof m.timestamp === 'number' &&
    typeof m.sequence === 'number' &&
    (m.headers === undefined ||
      (typeof m.headers === 'object' && m.headers !== null && !Array.isArray(m.headers)))
  )
}

export function livePayloadPreview(msg: Pick<LiveMessage, 'decoded' | 'data_base64'>, maxLength = 160): string {
  if (msg.decoded !== undefined && msg.decoded !== null) {
    const text = typeof msg.decoded === 'string' ? msg.decoded : JSON.stringify(msg.decoded)
    return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text
  }
  if (!msg.data_base64) return ''
  return getPayloadPreview(msg.data_base64, maxLength).replace(/\s+/g, ' ')
}

export type LiveStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting'
