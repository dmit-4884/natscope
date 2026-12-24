import { LiveGapReason, type LiveEntry, type LiveGap } from '@/gen/services/grpc/nats/v1/live/nats_live_service_pb'
import type { NatsMessage } from '@/gen/types/nats/nats_message_pb'
import { toDecodedPayload } from '@/api/decode'
import { fromWireSequence, historyId } from '@/shared/domain/sequence'
import { toMessageHeaders } from '@/utils/messageHeaders'
import { tsToMillis } from '@/utils/timestamp'
import type { FeedGap, FeedRow, GapReason, LiveMessage } from '../domain/feed'

let lastId = 0
export const nextRowId = (): string => `live-${++lastId}`

const REASONS: Record<LiveGapReason, GapReason> = {
  [LiveGapReason.UNSPECIFIED]: 'overflow',
  [LiveGapReason.DISPLAY_RATE]: 'rate',
  [LiveGapReason.OVERFLOW]: 'overflow',
  [LiveGapReason.REMOVED]: 'removed',
  [LiveGapReason.BACKLOG]: 'backlog',
  [LiveGapReason.DISCONNECTED]: 'nats',
  [LiveGapReason.RECREATED]: 'recreated',
}

function toLiveMessage(msg: NatsMessage): LiveMessage {
  const sequence = msg.sequence ? fromWireSequence(msg.sequence) : undefined
  const decoding = toDecodedPayload(msg.decoding)
  return {
    id: sequence ? historyId(sequence) : nextRowId(),
    subject: msg.subject,
    ...sequence,
    timestamp: tsToMillis(msg.timestamp),
    data_base64: msg.dataBase64,
    data_size: msg.dataSize,
    content_type: (msg.contentType as LiveMessage['content_type']) || undefined,
    headers: toMessageHeaders(msg.headers),
    decoded: decoding.decoded ?? undefined,
    decodedType: decoding.decoded_type ?? undefined,
    decodedAuto: decoding.decoded_auto,
    decodedSourceId: decoding.decoded_source_id,
    decodeError: decoding.decode_error ?? undefined,
    decodeNotes: decoding.decode_notes,
    truncated: msg.truncated || undefined,
    reply: msg.reply || undefined,
  }
}

function toGap(gap: LiveGap): FeedGap {
  return {
    id: nextRowId(),
    gap: REASONS[gap.reason],
    count: Number(gap.count),
    fromSequence: gap.fromSequence ? Number(gap.fromSequence) : undefined,
    toSequence: gap.toSequence ? Number(gap.toSequence) : undefined,
    since: gap.since && tsToMillis(gap.since),
    until: gap.until && tsToMillis(gap.until),
  }
}

export function toFeedRow({ entry }: LiveEntry): FeedRow | null {
  switch (entry.case) {
    case 'message':
      return toLiveMessage(entry.value)
    case 'gap':
      return toGap(entry.value)
    default:
      return null
  }
}
