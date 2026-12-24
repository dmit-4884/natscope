import type { Timestamp } from '@bufbuild/protobuf/wkt'
import type { LiveBatch, LiveCounters, LiveStarted, LiveStats } from '@/gen/services/grpc/nats/v1/live/nats_live_service_pb'
import { hasOwn } from '@/utils/hasOwn'
import { nextRowId, toFeedRow } from '../adapters/fromProto'
import { isGap, type FeedCounts, type FeedGap, type FeedLink, type FeedRow, type FeedSpeed, type GapReason } from '../domain/feed'

export const FEED_LIMITS = [25, 50, 100, 250, 500, 1000] as const
export type FeedLimit = (typeof FEED_LIMITS)[number]

/** Frames that come together are shown together. */
const SHOW_EVERY_MS = 50
const FRESH_MS = 800
const CHANGE_MS = 100
const MAX_COUNTED_SUBJECTS = 1000
/** Gaps that go on where the one before stopped. */
const RUNNING: GapReason[] = ['rate', 'overflow', 'removed']

export interface FeedState {
  /** Newest first. */
  rows: FeedRow[]
  limit: FeedLimit
  /** Rows that have just come. */
  fresh: ReadonlySet<string>
  counts: FeedCounts
  /** Messages per subject, of those that were shown. */
  subjectCounts: Record<string, number>
  /** Null until it is known. */
  speed: FeedSpeed | null
  paused: boolean
  /** Messages that came during the pause. */
  waiting: number
  link: FeedLink
  /** Subjects NATS refused to subscribe to. */
  deniedSubjects: string[]
  /** What went wrong with one of several subjects. */
  problem: string | null
}

/** Where to go on in a stream. */
export interface FeedPosition {
  sequence: bigint
  streamCreatedAt?: Timestamp
  seenAt?: Timestamp
}

const NO_COUNTS: FeedCounts = { received: 0, filtered: 0, skipped: 0 }
const NO_ROWS: ReadonlySet<string> = new Set()

const plus = (a: FeedCounts, b: FeedCounts, sign = 1): FeedCounts => ({
  received: a.received + sign * b.received,
  filtered: a.filtered + sign * b.filtered,
  skipped: a.skipped + sign * b.skipped,
})

/** The newest `limit` messages with the gaps between them. A gap older than all of them goes when messages went with it. */
function newest(rows: FeedRow[], limit: number): FeedRow[] {
  let messages = 0
  for (let i = 0; i < rows.length; i++) {
    if (!isGap(rows[i]) && ++messages > limit) {
      let end = i
      while (end > 0 && isGap(rows[end - 1])) end--
      return rows.slice(0, end)
    }
  }
  return rows
}

function joined(older: FeedRow | undefined, newer: FeedGap): FeedGap | null {
  if (!older || !isGap(older) || older.gap !== newer.gap || !RUNNING.includes(newer.gap)) return null
  // A count that is not known makes the sum unknown.
  const count = older.count && newer.count ? older.count + newer.count : 0
  return { ...older, count, toSequence: newer.toSequence ?? older.toSequence }
}

function countsOf(rows: FeedRow[]): FeedCounts {
  const skipped = rows.reduce((n, row) => n + (isGap(row) ? row.count : 0), 0)
  return { received: rows.filter((row) => !isGap(row)).length + skipped, filtered: 0, skipped }
}

/** Puts `incoming`, oldest first, on top of `rows`, newest first. */
function onTop(incoming: FeedRow[], rows: FeedRow[], limit: number): FeedRow[] {
  const top: FeedRow[] = []
  let below = rows
  for (const row of incoming) {
    const before = top.length > 0 ? top[top.length - 1] : below[0]
    const merged = isGap(row) ? joined(before, row) : null
    if (!merged) {
      top.push(row)
      continue
    }
    if (top.length > 0) top.pop()
    else below = below.slice(1)
    top.push(merged)
  }
  return newest([...top.reverse(), ...below], limit)
}

/**
 * What a live view shows: the messages that came, every place where some are missing, and the counters. It outlives its
 * connection: a view that comes back goes on from where it stopped, or shows the hole.
 */
export class LiveFeed {
  private state: FeedState
  private readonly listeners = new Set<() => void>()

  /** Came since the last time the rows were shown, oldest first. */
  private incoming: FeedRow[] = []
  /** Came during the pause, newest first. */
  private held: FeedRow[] = []
  private showTimer: ReturnType<typeof setTimeout> | null = null
  private freshTimer: ReturnType<typeof setTimeout> | null = null

  /** The counts before the running connection, less what Clear took off, and those of the connection itself. */
  private before = NO_COUNTS
  private running = NO_COUNTS

  private streamCreatedAt?: Timestamp
  /** When natscope last had the stream before it, by its own clock. */
  private seenAt?: Timestamp
  /** The last sequence dealt with; null without a stream. */
  private sequence: bigint | null = null
  /** The last sequence before this feed, for reading it again with another filter. */
  private origin: bigint | null = null
  private filter: string | null = null

  /** Since when the feed has not been listening, after it had been. */
  private away: { reason: GapReason; since: number } | null = null

  constructor(limit: FeedLimit) {
    this.state = {
      rows: [],
      limit,
      fresh: NO_ROWS,
      counts: NO_COUNTS,
      subjectCounts: {},
      speed: null,
      paused: false,
      waiting: 0,
      link: { status: 'idle' },
      deniedSubjects: [],
      problem: null,
    }
  }

  getState = (): FeedState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private set(change: Partial<FeedState>): void {
    this.state = { ...this.state, ...change }
    this.listeners.forEach((listener) => listener())
  }

  /** A connection opens. One that follows the last at once is there because the view asks for something else now. */
  opening(): void {
    if (this.away?.reason === 'stopped' && Date.now() - this.away.since < CHANGE_MS) this.away.reason = 'changed'
  }

  /** Where the next connection to the stream goes on; null for a feed that has not started. */
  position(): FeedPosition | null {
    return this.sequence === null ? null : { sequence: this.sequence + 1n, streamCreatedAt: this.streamCreatedAt, seenAt: this.seenAt }
  }

  /** Reads the stream from the start of the feed again when the filter is another one than before. */
  useFilter(filter: string): void {
    if (this.filter !== null && this.filter !== filter && this.origin !== null) {
      this.empty()
      this.before = this.running = NO_COUNTS
      this.sequence = this.origin
      this.set({ counts: NO_COUNTS })
    }
    this.filter = filter
  }

  setLink(link: FeedLink): void {
    this.set({ link, speed: link.status === 'live' && !link.natsDown ? this.state.speed : null })
  }

  /** The connection runs. */
  started({ nextSequence, streamCreatedAt, seenAt }: LiveStarted): void {
    this.seenAt = seenAt
    if (nextSequence > 0n) {
      const last = nextSequence - 1n
      const known = this.streamCreatedAt
      const anew = known && streamCreatedAt && (known.seconds !== streamCreatedAt.seconds || known.nanos !== streamCreatedAt.nanos)
      this.streamCreatedAt = streamCreatedAt
      if (this.origin === null || anew) this.origin = last
      if (this.sequence === null || anew) this.sequence = last
    } else if (this.away) {
      const { reason, since } = this.away
      this.take([{ id: nextRowId(), gap: reason, count: 0, since, until: Date.now() }])
    }
    this.away = null
    if (this.state.deniedSubjects.length > 0 || this.state.problem) this.set({ deniedSubjects: [], problem: null })
    this.setLink({ status: 'live', natsDown: false })
  }

  /** The connection ended, or is about to. */
  ended(reason: GapReason): void {
    this.before = plus(this.before, this.running)
    this.running = NO_COUNTS
    // Before anything came there is no place a message could be missing at.
    if (this.state.link.status === 'live' && (this.state.rows.length > 0 || this.incoming.length > 0 || reason !== 'stopped')) {
      this.away ??= { reason, since: Date.now() }
    }
  }

  batch({ entries, counters }: LiveBatch): void {
    const rows = entries.map(toFeedRow).filter((row) => row !== null)
    this.count(counters)
    this.take(rows)
  }

  stats({ counters, messagesPerSecond, bytesPerSecond, seenAt }: LiveStats): void {
    this.seenAt = seenAt
    this.count(counters)
    const speed = messagesPerSecond === undefined ? null : { messages: messagesPerSecond, bytes: bytesPerSecond ?? 0 }
    const { speed: shown } = this.state
    if (speed?.messages !== shown?.messages || speed?.bytes !== shown?.bytes) this.set({ speed })
    this.showSoon()
  }

  denied(subject: string): void {
    const { deniedSubjects } = this.state
    if (!deniedSubjects.includes(subject)) this.set({ deniedSubjects: [...deniedSubjects, subject] })
  }

  setProblem(problem: string): void {
    this.set({ problem })
  }

  pause(): void {
    this.show()
    this.set({ paused: true })
  }

  resume(): void {
    this.show()
    const { rows, limit } = this.state
    const held = this.held
    this.held = []
    this.set({ paused: false, waiting: 0, rows: onTop(held.reverse(), rows, limit) })
  }

  setLimit(limit: FeedLimit): void {
    this.held = newest(this.held, limit)
    this.set({ limit, rows: newest(this.state.rows, limit) })
  }

  /** Takes a message deleted from the stream off the list. */
  remove(sequence: number): void {
    const others = (row: FeedRow) => isGap(row) || row.sequence !== sequence
    this.held = this.held.filter(others)
    this.set({ rows: this.state.rows.filter(others) })
  }

  clear(): void {
    this.empty()
    this.before = plus(NO_COUNTS, this.running, -1)
    this.origin = this.sequence
    this.set({ counts: NO_COUNTS })
  }

  private empty(): void {
    if (this.showTimer) clearTimeout(this.showTimer)
    this.showTimer = null
    this.incoming = []
    this.held = []
    this.set({ rows: [], waiting: 0, fresh: NO_ROWS, subjectCounts: {} })
  }

  private count(counters: LiveCounters | undefined): void {
    if (!counters) return
    this.running = {
      received: Number(counters.received),
      filtered: Number(counters.filtered),
      skipped: Number(counters.skipped),
    }
    if (counters.sequence > 0n) this.sequence = counters.sequence
  }

  private take(rows: FeedRow[]): void {
    if (rows.length === 0) return
    const anew = rows.findIndex((row) => isGap(row) && row.gap === 'recreated')
    if (anew >= 0) {
      // The sequences of the rows so far belong to other messages now.
      rows = rows.slice(anew)
      this.empty()
      this.before = plus(countsOf(rows), this.running, -1)
    }
    this.incoming.push(...rows)
    this.showSoon()
  }

  private showSoon(): void {
    this.showTimer ??= setTimeout(() => this.show(), SHOW_EVERY_MS)
  }

  private show(): void {
    if (this.showTimer) clearTimeout(this.showTimer)
    this.showTimer = null
    const counts = plus(this.before, this.running)
    if (this.incoming.length === 0) {
      const { received, filtered, skipped } = this.state.counts
      if (counts.received !== received || counts.filtered !== filtered || counts.skipped !== skipped) this.set({ counts })
      return
    }

    const incoming = this.incoming
    this.incoming = []
    const subjectCounts = { ...this.state.subjectCounts }
    let known = Object.keys(subjectCounts).length
    let messages = 0
    for (const row of incoming) {
      if (isGap(row)) continue
      messages++
      if (hasOwn(subjectCounts, row.subject)) subjectCounts[row.subject]++
      else if (known < MAX_COUNTED_SUBJECTS) {
        subjectCounts[row.subject] = 1
        known++
      }
    }
    const { paused, limit, rows, waiting } = this.state
    if (paused) {
      this.held = onTop(incoming, this.held, limit)
      this.set({ counts, subjectCounts, waiting: waiting + messages })
      return
    }
    const fresh = new Set(newest([...incoming].reverse(), limit).map((row) => row.id))
    this.set({ counts, subjectCounts, rows: onTop(incoming, rows, limit), fresh })
    if (this.freshTimer) clearTimeout(this.freshTimer)
    this.freshTimer = setTimeout(() => this.set({ fresh: NO_ROWS }), FRESH_MS)
  }
}
