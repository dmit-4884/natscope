import { subjectsOverlap } from '@/shared/domain/subjectMatch'
import type { ConsumerInfo, StreamInfo } from '@/types/nats'
import { formatCount, formatDateTime, formatDuration, formatNsDuration } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { getFilterSubjectsArray, seesWholeStream } from './consumerUtils'

const IDLE_PULL_MS = 60_000
/** Without an ack for this long nobody can say any more that the clients are at work. */
const ACK_SILENCE_MS = 30_000
const STREAM_FULL_RATIO = 0.9
const OLDEST_SHARE = 0.1

export type ConsumerKind = 'pull' | 'push'

type IssueKind =
  | 'paused'
  | 'ack_limit'
  | 'at_ack_limit'
  | 'no_subscriber'
  | 'no_subject'
  | 'starts_later'
  | 'gave_up'
  | 'nobody_pulling'
  | 'redelivering'
  | 'stream_full'

export interface ConsumerIssue {
  kind: IssueKind
  severity: 'error' | 'warning'
  label: string
  detail: string
}

export type ConsumerState = 'stuck' | 'warning' | 'working' | 'caught_up'

export function consumerKind(consumer: ConsumerInfo): ConsumerKind {
  return consumer.config?.deliver_subject ? 'push' : 'pull'
}

function waiting(count: number): string {
  return `${plural(count, 'message is', 'messages are', formatCount)} waiting`
}

function ago(ms: number): string {
  return formatDuration(Math.max(0, Math.floor(ms / 1000)))
}

function pausedIssue(consumer: ConsumerInfo): ConsumerIssue {
  const until = consumer.pause_until ? new Date(consumer.pause_until) : null
  return {
    kind: 'paused',
    severity: 'warning',
    label: 'Paused',
    detail:
      until && !Number.isNaN(until.getTime())
        ? `Delivery is paused until ${formatDateTime(until)}.`
        : 'Delivery is paused.',
  }
}

function ackLimitIssue(consumer: ConsumerInfo, now: number): ConsumerIssue {
  const max = consumer.config?.max_ack_pending ?? 0
  const lastAck = consumer.ack_floor?.last_active
  const ackWait = (consumer.config?.ack_wait ?? 0) / 1_000_000
  const silence = lastAck == null ? Infinity : now - lastAck
  const atLimit = `${waiting(consumer.num_ack_pending)} for an ack, the most this consumer allows (max ack pending ${formatCount(max)}).`
  const atWork = { kind: 'at_ack_limit', severity: 'warning', label: 'At its ack limit' } as const
  if (silence <= ACK_SILENCE_MS) {
    return { ...atWork, detail: `${atLimit} Clients are still acking, so it is busy rather than stuck; new messages go out as acks free a slot.` }
  }
  if (silence <= ackWait) {
    return {
      ...atWork,
      detail:
        `${atLimit} The last ack came ${ago(silence)} ago. The clients have ${ago(ackWait)} for each message, so they may still be at ` +
        'work, or gone. Nothing new is delivered until they ack or that time runs out.',
    }
  }
  return {
    kind: 'ack_limit',
    severity: 'error',
    label: 'Ack limit reached',
    detail:
      `${atLimit} ${lastAck != null ? `No ack came in for ${ago(silence)}. ` : ''}` +
      'Nothing new is delivered until clients ack or the ack wait runs out.',
  }
}

/**
 * Messages that ran out of delivery attempts: how many, `true` when the server only tells that there are some, or 0. They
 * keep their redelivery count after they stop waiting for an ack, and the ack floor stays before them until every later
 * message is acknowledged.
 */
function gaveUpOn({ config, delivered, ack_floor: floor, num_ack_pending: ackPending, num_redelivered }: ConsumerInfo): number | true {
  if ((config?.max_deliver ?? 0) <= 0 || config?.ack_policy === 'none') return 0
  const known = Math.max(0, (num_redelivered ?? 0) - ackPending)
  if (known > 0) return known
  return ackPending === 0 && (floor?.stream_seq ?? 0) < (delivered?.stream_seq ?? 0) && (delivered?.consumer_seq ?? 0) > 0 ? true : 0
}

function gaveUpIssue(consumer: ConsumerInfo): ConsumerIssue | null {
  const count = gaveUpOn(consumer)
  if (!count) return null
  const attempts = plural(consumer.config?.max_deliver ?? 0, 'attempt')
  return {
    kind: 'gave_up',
    severity: 'warning',
    label: 'Gave up on messages',
    detail:
      `${count === true ? 'Some messages' : plural(count, 'message', undefined, formatCount)} ran out of delivery attempts without an ack ` +
      `(max deliver: ${attempts}). This consumer does not deliver ${count === 1 ? 'it' : 'them'} again.`,
  }
}

/** A stream takes the subjects of its sources too, and those are not known here. */
const takesForeignSubjects = ({ config }: StreamInfo) => !!config.mirror || (config.sources?.length ?? 0) > 0

function noSubjectIssue(consumer: ConsumerInfo, stream: StreamInfo | undefined): ConsumerIssue | null {
  const filters = getFilterSubjectsArray(consumer)
  if (!stream || filters.length === 0 || stream.subjects.length === 0 || takesForeignSubjects(stream)) return null
  if (filters.some((filter) => stream.subjects.some((subject) => subjectsOverlap(filter, subject)))) return null
  return {
    kind: 'no_subject',
    severity: 'error',
    label: 'Filter matches nothing',
    detail:
      `Stream ${stream.name} takes ${stream.subjects.join(', ')}, and none of it matches the filter ${filters.join(', ')}: ` +
      'no new message reaches this consumer. Correct the filter or the subjects of the stream.',
  }
}

function startsLaterIssue(consumer: ConsumerInfo, stream: StreamInfo | undefined): ConsumerIssue | null {
  const next = (consumer.delivered?.stream_seq ?? 0) + 1
  // The numbers of the stream may be older than those of a consumer at work, so only one that has not begun counts.
  if (!stream?.state || (consumer.delivered?.consumer_seq ?? 0) > 0 || !consumer.config?.opt_start_seq || next <= stream.state.last_seq + 1) return null
  return {
    kind: 'starts_later',
    severity: 'warning',
    label: 'Starts later',
    detail:
      `Delivery starts with message #${next}, and stream ${stream.name} is at #${stream.state.last_seq}: ` +
      `the ${plural(next - stream.state.last_seq - 1, 'message', undefined, formatCount)} before that one will not be delivered.`,
  }
}

function streamFillOf(stream: StreamInfo): number {
  const { max_msgs: maxMsgs = -1, max_bytes: maxBytes = -1 } = stream.config
  const byMsgs = maxMsgs > 0 ? stream.messages / Number(maxMsgs) : 0
  const byBytes = maxBytes > 0 ? stream.bytes / Number(maxBytes) : 0
  return Math.max(byMsgs, byBytes)
}

/**
 * The messages that left the stream before the consumer reached them, by their first and last sequence; null for none. A
 * consumer that has delivered nothing yet stands before its start. Of a filtered one the server does not tell which of the
 * gone messages were on its subjects.
 */
export function lostMessages(consumer: ConsumerInfo, stream: StreamInfo | undefined): [first: number, last: number] | null {
  const next = (consumer.delivered?.stream_seq ?? 0) + 1
  if (!stream?.state || next >= stream.state.first_seq || !seesWholeStream(consumer, stream.subjects)) return null
  return [next, stream.state.first_seq - 1]
}

/** `#5` or `#5–#9`. */
export const sequenceRange = ([first, last]: [number, number]) =>
  first === last ? `#${first}` : `#${first}–#${last}`

function losingIssue(consumer: ConsumerInfo, stream: StreamInfo | undefined): ConsumerIssue | null {
  if (!stream?.state || consumer.num_pending === 0 || !seesWholeStream(consumer, stream.subjects)) return null
  const fill = (stream.config.discard ?? 'old') === 'old' ? streamFillOf(stream) : 0
  const isFull = fill >= STREAM_FULL_RATIO
  const maxAge = stream.config.max_age ?? 0
  const why = isFull
    ? `Stream ${stream.name} is ${Math.min(100, Math.floor(fill * 100))}% full and drops its oldest messages when full.`
    : `Stream ${stream.name} drops messages older than ${formatNsDuration(maxAge)}.`

  const lost = lostMessages(consumer, stream)
  if (lost && (isFull || maxAge > 0)) {
    return {
      kind: 'stream_full',
      severity: 'warning',
      label: 'Losing messages',
      detail:
        `${why} ${lost[0] === lost[1] ? 'Message' : 'Messages'} ${sequenceRange(lost)} went before this consumer reached ${lost[0] === lost[1] ? 'it' : 'them'}, and more may ` +
        'go the same way.',
    }
  }
  const next = (consumer.delivered?.stream_seq ?? 0) + 1
  if (!isFull || next - stream.state.first_seq >= stream.messages * OLDEST_SHARE) return null
  return {
    kind: 'stream_full',
    severity: 'warning',
    label: 'May lose messages',
    detail: `${why} The next message for this consumer is among the oldest, so it may be gone before the consumer gets it.`,
  }
}

/** Why nobody seems to pull; null while somebody does, or did a moment ago. */
function pullSilence(consumer: ConsumerInfo, now: number): string | null {
  if ((consumer.num_waiting ?? 0) > 0) return null
  if ((consumer.delivered?.consumer_seq ?? 0) === 0) return 'no client has pulled yet'
  const last = consumer.delivered?.last_active
  // The server keeps the time in memory only.
  if (last == null) return 'no client is pulling. The server has restarted since the last delivery, so it does not know when that was'
  return now - last > IDLE_PULL_MS ? `no client has pulled for ${ago(now - last)}` : null
}

export function consumerIssues(consumer: ConsumerInfo, stream: StreamInfo | undefined, now: number): ConsumerIssue[] {
  const issues: ConsumerIssue[] = []
  const at = consumer.time_stamp ?? now
  const pending = consumer.num_pending
  const paused = consumer.paused === true
  const max = consumer.config?.max_ack_pending ?? 0
  const blocked = max > 0 && consumer.num_ack_pending >= max

  if (paused) issues.push(pausedIssue(consumer))
  if (blocked) issues.push(ackLimitIssue(consumer, at))

  if (!paused && pending > 0 && consumerKind(consumer) === 'push' && !consumer.push_bound) {
    issues.push({
      kind: 'no_subscriber',
      severity: 'error',
      label: 'No subscriber',
      detail: `${waiting(pending)}, and nobody is subscribed to ${consumer.config?.deliver_subject}, where this push consumer delivers.`,
    })
  }

  const silence = !paused && !blocked && pending > 0 && consumerKind(consumer) === 'pull' ? pullSilence(consumer, at) : null
  if (silence) {
    issues.push({ kind: 'nobody_pulling', severity: 'warning', label: 'Nobody pulling', detail: `${waiting(pending)}, and ${silence}.` })
  }

  // The count holds those given up on too, and does not tell them apart.
  const redelivered = gaveUpOn(consumer) ? 0 : (consumer.num_redelivered ?? 0)
  if (redelivered > 0 && consumer.num_ack_pending > 0) {
    const ackWait = consumer.config?.ack_wait
    issues.push({
      kind: 'redelivering',
      severity: 'warning',
      label: 'Redelivering',
      detail:
        `${plural(redelivered, 'unacknowledged message was', 'unacknowledged messages were', formatCount)} delivered again: a client ` +
        `rejected ${redelivered === 1 ? 'it' : 'them'} or did not ack within the ack wait${ackWait ? ` (${formatNsDuration(ackWait)})` : ''}.`,
    })
  }

  for (const issue of [noSubjectIssue(consumer, stream), gaveUpIssue(consumer), startsLaterIssue(consumer, stream), losingIssue(consumer, stream)]) {
    if (issue) issues.push(issue)
  }

  return issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
}

export function consumerState(consumer: ConsumerInfo, issues: ConsumerIssue[]): ConsumerState {
  if (issues.some((i) => i.severity === 'error')) return 'stuck'
  if (issues.length > 0) return 'warning'
  if (consumer.num_pending > 0 || consumer.num_ack_pending > 0) return 'working'
  return 'caught_up'
}

const STATE_RANK: Record<ConsumerState, number> = { stuck: 0, warning: 1, working: 2, caught_up: 3 }

export function compareByHealth(
  a: { consumer: ConsumerInfo; state: ConsumerState },
  b: { consumer: ConsumerInfo; state: ConsumerState },
): number {
  return (
    STATE_RANK[a.state] - STATE_RANK[b.state] ||
    (a.consumer.stream_name ?? '').localeCompare(b.consumer.stream_name ?? '') ||
    a.consumer.name.localeCompare(b.consumer.name)
  )
}

export function statusText(issues: ConsumerIssue[], state: ConsumerState): string {
  if (issues.length > 0) return issues.map((i) => i.label).join(', ')
  return state === 'working' ? 'Catching up' : 'Caught up'
}
