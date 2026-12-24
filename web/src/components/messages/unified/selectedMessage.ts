import { historyId } from '@/shared/domain/sequence'
import type { LiveMessage } from '@/contexts/live'
import type { Message } from '@/types/nats'
import type { SelectedMessage } from '@/types/messages'

/**
 * Builds the detail-panel selection from a history Message — single source
 * for the row-click path (UnifiedMessageList) and arrow navigation, so both
 * produce identical ids (`history-<seq>`) and field mapping.
 */
export function toSelectedHistoryMessage(msg: Message): SelectedMessage {
  return {
    id: historyId(msg),
    sequence: msg.sequence,
    exact_sequence: msg.exact_sequence,
    subject: msg.subject,
    timestamp: msg.timestamp,
    data_base64: msg.data_base64,
    data_size: msg.data_size,
    content_type: msg.content_type,
    headers: msg.headers,
    decoded: msg.decoded ?? undefined,
    decodedType: msg.decoded_type ?? undefined,
    decodeError: msg.decode_error ?? undefined,
    decodeNotes: msg.decode_notes,
    decodedAuto: msg.decoded_auto,
    decodedSourceId: msg.decoded_source_id,
    truncated: msg.truncated ?? undefined,
    isLive: false,
  }
}

/**
 * A message with a sequence is the one the history has, wherever it was clicked. One without a sequence came over core
 * NATS, and what the list has of it is all there is.
 */
export function toSelectedLiveMessage(msg: LiveMessage): SelectedMessage {
  return { ...msg, isLive: !msg.sequence }
}
