import type { NatsMessage } from '@/gen/types/nats/nats_message_pb'
import { toDecodedPayload } from '@/api/decode'
import type { DecodedPayload } from '@/types/decode'
import { toMessageHeaders } from '@/utils/messageHeaders'
import type { MessageHeaders } from '@/types/messages'
import { fromWireSequence } from '@/shared/domain/sequence'
import { tsToMillis } from '@/utils/timestamp'

export interface LiveMessagePayload extends Omit<DecodedPayload, 'decoded'> {
  stream_name: string
  subject: string
  sequence?: number
  timestamp: number
  data_base64: string
  data_size: number
  content_type?: 'json' | 'text' | 'binary'
  headers?: MessageHeaders
  decoded?: unknown
  /** Server capped payload; data_size still holds the original byte count. */
  truncated?: boolean
  reply?: string
}

/** Proto NatsMessage → LiveMessagePayload. */
export function toLiveMessagePayload(msg: NatsMessage, streamName: string): LiveMessagePayload {
  return {
    stream_name: msg.stream || streamName,
    subject: msg.subject,
    ...(msg.sequence ? fromWireSequence(msg.sequence) : {}),
    timestamp: tsToMillis(msg.timestamp),
    data_base64: msg.dataBase64,
    data_size: msg.dataSize,
    content_type: (msg.contentType as 'json' | 'text' | 'binary') || undefined,
    headers: toMessageHeaders(msg.headers),
    ...toDecodedPayload(msg.decoding),
    truncated: msg.truncated || undefined,
    reply: msg.reply || undefined,
  }
}
