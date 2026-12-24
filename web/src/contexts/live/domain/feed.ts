import type { AccessCheck } from '@/shared/domain/access'
import type { DecodeNotes } from '@/types/decode'
import type { MessageHeaders } from '@/types/messages'

/** A message of a live feed. One read from a stream has its sequence, and the id its history row has. */
export interface LiveMessage {
  id: string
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
  /** The server capped the payload; data_size still holds the original byte count. */
  truncated?: boolean
  reply?: string
}

/**
 * Why messages are missing at a place of the feed:
 * - `rate`: over the display rate;
 * - `overflow`: they came faster than natscope could pass them on;
 * - `removed`: they had left the stream before natscope read them;
 * - `backlog`: too many had come while the feed was away;
 * - `nats`: natscope had lost its NATS server;
 * - `recreated`: the stream counts its sequences anew;
 * - `hidden`, `stopped`, `changed`, `offline`: this page was not listening.
 */
export type GapReason = 'rate' | 'overflow' | 'removed' | 'backlog' | 'nats' | 'recreated' | 'hidden' | 'stopped' | 'changed' | 'offline'

/** A place in the feed where messages are missing. */
export interface FeedGap {
  id: string
  gap: GapReason
  /** 0 when nobody knows. */
  count: number
  fromSequence?: number
  toSequence?: number
  since?: number
  until?: number
}

export type FeedRow = LiveMessage | FeedGap

export function isGap(row: object): row is FeedGap {
  return 'gap' in row
}

/** What became of the messages: received = shown + filtered + skipped. */
export interface FeedCounts {
  received: number
  filtered: number
  skipped: number
}

/** Messages and bytes per second. */
export interface FeedSpeed {
  messages: number
  bytes: number
}

/**
 * How the feed is connected. Without help, `reconnecting` and the two causes about other tabs become live again;
 * `stopped` for another cause waits for the user.
 */
export type FeedLink =
  | { status: 'idle' }
  | { status: 'connecting' }
  | { status: 'live'; natsDown: boolean }
  | { status: 'reconnecting'; error: string }
  | { status: 'stopped'; cause: 'failed' | 'too_many' | 'taken_over'; error: string; access?: AccessCheck }
