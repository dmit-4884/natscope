import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { create } from '@bufbuild/protobuf'
import { TimestampSchema } from '@bufbuild/protobuf/wkt'
import {
  LiveBatchSchema,
  LiveCountersSchema,
  LiveGapReason,
  LiveStartedSchema,
  LiveStatsSchema,
} from '@/gen/services/grpc/nats/v1/live/nats_live_service_pb'
import { isGap } from '../domain/feed'
import { LiveFeed } from './LiveFeed'

const CREATED = create(TimestampSchema, { seconds: 1n })

const started = (nextSequence = 0n, seconds = 1n) =>
  create(LiveStartedSchema, { nextSequence, streamCreatedAt: nextSequence ? create(TimestampSchema, { seconds }) : undefined })

type Entry = number | string | { gap: LiveGapReason; count: number; from?: number; to?: number }

/** A batch of stored messages by their numbers, core NATS messages by their subjects, and gaps. */
function batch(entries: Entry[], counters: { received: number; filtered?: number; skipped?: number; sequence?: number }) {
  return create(LiveBatchSchema, {
    entries: entries.map((entry) => {
      if (typeof entry === 'object') {
        const value = { reason: entry.gap, count: BigInt(entry.count), fromSequence: BigInt(entry.from ?? 0), toSequence: BigInt(entry.to ?? 0) }
        return { entry: { case: 'gap' as const, value } }
      }
      const message = typeof entry === 'number' ? { sequence: BigInt(entry), subject: `s.${entry}` } : { subject: entry }
      return { entry: { case: 'message' as const, value: message } }
    }),
    counters: count(counters),
  })
}

const count = ({ received, filtered = 0, skipped = 0, sequence = 0 }: { received: number; filtered?: number; skipped?: number; sequence?: number }) =>
  create(LiveCountersSchema, { received: BigInt(received), filtered: BigInt(filtered), skipped: BigInt(skipped), sequence: BigInt(sequence) })

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** The rows, newest first: messages by number or subject, gaps by reason and count. */
const rows = (feed: LiveFeed) =>
  feed.getState().rows.map((row) => (isGap(row) ? `${row.gap}:${row.count}` : row.sequence ?? row.subject))

const show = () => vi.advanceTimersByTime(60)

describe('LiveFeed', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the messages newest first and keeps the last ones up to its limit', () => {
    const feed = new LiveFeed(25)
    feed.started(started(1n))
    feed.batch(batch(range(1, 100), { received: 100, sequence: 100 }))
    feed.batch(batch(range(101, 130), { received: 130, sequence: 130 }))
    show()

    expect(rows(feed)).toEqual(range(106, 130).reverse())
    expect(feed.getState().counts).toEqual({ received: 130, filtered: 0, skipped: 0 })
    expect(feed.position()).toEqual({ sequence: 131n, streamCreatedAt: CREATED })
  })

  it('goes on in its stream without a gap, and adds up the counts of its connections', () => {
    const feed = new LiveFeed(25)
    feed.started(started(1n))
    feed.batch(batch([1, 2], { received: 2, sequence: 2 }))
    show()
    feed.ended('hidden')
    feed.setLink({ status: 'idle' })
    expect(feed.position()?.sequence).toBe(3n)

    vi.advanceTimersByTime(60_000)
    feed.started(started(3n))
    feed.batch(batch([3, 4], { received: 2, sequence: 4 }))
    show()

    expect(rows(feed)).toEqual([4, 3, 2, 1])
    expect(feed.getState().counts.received).toBe(4)
  })

  it('shows the hole a feed of core NATS subjects has after it was away', () => {
    const feed = new LiveFeed(25)
    feed.started(started())
    feed.batch(batch(['a'], { received: 1 }))
    show()
    feed.ended('hidden')
    feed.setLink({ status: 'idle' })
    vi.advanceTimersByTime(15_000)
    feed.started(started())
    feed.batch(batch(['b'], { received: 1 }))
    show()

    expect(rows(feed)).toEqual(['b', 'hidden:0', 'a'])
    const gap = feed.getState().rows.find(isGap)
    expect(gap!.until! - gap!.since!).toBe(15_000)
    expect(feed.getState().counts.received).toBe(2)
  })

  it('names the first reason when several connections in a row fail', () => {
    const feed = new LiveFeed(25)
    feed.started(started())
    feed.ended('offline')
    feed.setLink({ status: 'reconnecting', error: 'x' })
    vi.advanceTimersByTime(1000)
    feed.ended('hidden')
    feed.setLink({ status: 'connecting' })
    feed.ended('offline')
    feed.started(started())
    show()
    expect(rows(feed)).toEqual(['offline:0'])
  })

  it('tells a changed subscription from one that was stopped', () => {
    const feed = new LiveFeed(25)
    const reopenAfter = (ms: number) => {
      feed.batch(batch(['a'], { received: 1 }))
      show()
      feed.ended('stopped')
      feed.setLink({ status: 'idle' })
      vi.advanceTimersByTime(ms)
      feed.opening()
      vi.advanceTimersByTime(300)
      feed.started(started())
      show()
      return rows(feed)[0]
    }
    feed.started(started())
    expect(reopenAfter(0)).toBe('changed:0')
    expect(reopenAfter(5000)).toBe('stopped:0')
  })

  it('joins the gaps of one run and leaves others apart', () => {
    const feed = new LiveFeed(25)
    feed.started(started(1n))
    const rate = LiveGapReason.DISPLAY_RATE
    feed.batch(batch([1, { gap: rate, count: 3, from: 2, to: 4 }], { received: 4, skipped: 3, sequence: 4 }))
    show()
    feed.batch(batch([{ gap: rate, count: 5, from: 5, to: 9 }, { gap: LiveGapReason.REMOVED, count: 1, from: 10, to: 10 }, 11], { received: 11, skipped: 9, sequence: 11 }))
    show()

    expect(rows(feed)).toEqual([11, 'removed:1', 'rate:8', 1])
    expect(feed.getState().rows[2]).toMatchObject({ fromSequence: 2, toSequence: 9 })
    expect(feed.getState().counts).toEqual({ received: 11, filtered: 0, skipped: 9 })
  })

  it('drops a gap along with the older messages the limit takes away', () => {
    const feed = new LiveFeed(25)
    feed.started(started(1n))
    feed.batch(batch([1, { gap: LiveGapReason.REMOVED, count: 1, from: 2, to: 2 }, ...range(3, 27)], { received: 27, skipped: 1, sequence: 27 }))
    show()
    expect(rows(feed)).toEqual(range(3, 27).reverse())
  })

  it('counts what comes during a pause and shows the last of it afterwards, also after the page was hidden', () => {
    const feed = new LiveFeed(25)
    feed.started(started(1n))
    feed.batch(batch([1], { received: 1, sequence: 1 }))
    feed.pause()
    feed.batch(batch(range(2, 60), { received: 60, sequence: 60 }))
    show()
    expect(rows(feed)).toEqual([1])
    expect(feed.getState()).toMatchObject({ paused: true, waiting: 59 })

    feed.ended('hidden')
    feed.setLink({ status: 'idle' })
    feed.started(started(61n))
    feed.batch(batch([61], { received: 1, sequence: 61 }))
    show()
    expect(feed.getState().waiting).toBe(60)

    feed.resume()
    expect(rows(feed)).toEqual(range(37, 61).reverse())
    expect(feed.getState()).toMatchObject({ paused: false, waiting: 0, counts: { received: 61 } })
  })

  it('starts the counts anew on Clear, whatever is counted already', () => {
    const feed = new LiveFeed(25)
    feed.started(started())
    feed.batch(batch(range(1, 50).map(String), { received: 50 }))
    feed.clear()
    show()
    expect(feed.getState()).toMatchObject({ rows: [], counts: { received: 0 }, subjectCounts: {} })

    feed.stats(create(LiveStatsSchema, { counters: count({ received: 50 }) }))
    show()
    expect(feed.getState().counts.received).toBe(0)

    feed.batch(batch(['x', 'y', 'z'], { received: 53 }))
    show()
    expect(feed.getState().counts.received).toBe(3)
    expect(rows(feed)).toEqual(['z', 'y', 'x'])
  })

  it('reads the stream again from its start when the filter changes, or from the last Clear', () => {
    const feed = new LiveFeed(25)
    feed.useFilter('a')
    feed.started(started(5n))
    feed.batch(batch([5, 6], { received: 8, filtered: 6, sequence: 12 }))
    show()

    feed.useFilter('a')
    expect(feed.position()?.sequence).toBe(13n)
    feed.ended('stopped')
    feed.useFilter('b')
    expect(feed.position()?.sequence).toBe(5n)
    expect(feed.getState()).toMatchObject({ rows: [], counts: { received: 0, filtered: 0, skipped: 0 } })

    feed.started(started(5n))
    feed.batch(batch([12], { received: 8, filtered: 7, sequence: 12 }))
    show()
    feed.clear()
    feed.ended('stopped')
    feed.useFilter('')
    expect(feed.position()?.sequence).toBe(13n)
  })

  it('leaves the rows of a stream that is gone and starts in the new one', () => {
    const feed = new LiveFeed(25)
    feed.started(started(1n))
    feed.batch(batch([1, 2, 3], { received: 3, sequence: 3 }))
    show()
    feed.ended('offline')
    feed.started(started(1n, 99n))
    feed.batch(batch([{ gap: LiveGapReason.RECREATED, count: 0 }, 1], { received: 1, sequence: 1 }))
    show()

    expect(rows(feed)).toEqual([1, 'recreated:0'])
    expect(feed.getState().counts.received).toBe(1)
    expect(feed.position()).toEqual({ sequence: 2n, streamCreatedAt: create(TimestampSchema, { seconds: 99n }) })
  })

  it('knows no speed until it is measured, and none while NATS is down', () => {
    const feed = new LiveFeed(25)
    feed.started(started())
    feed.stats(create(LiveStatsSchema, { counters: count({ received: 0 }) }))
    expect(feed.getState().speed).toBeNull()
    feed.stats(create(LiveStatsSchema, { counters: count({ received: 4 }), messagesPerSecond: 1.9, bytesPerSecond: 100 }))
    expect(feed.getState().speed).toEqual({ messages: 1.9, bytes: 100 })
    feed.setLink({ status: 'live', natsDown: true })
    expect(feed.getState().speed).toBeNull()
  })

  it('takes a deleted message off the list', () => {
    const feed = new LiveFeed(25)
    feed.started(started(1n))
    feed.batch(batch([1, 2, 3], { received: 3, sequence: 3 }))
    show()
    feed.remove(2)
    expect(rows(feed)).toEqual([3, 1])
  })

  it('gives a stored message the id its history row has', () => {
    const feed = new LiveFeed(25)
    feed.started(started(7n))
    feed.batch(batch([7], { received: 1, sequence: 7 }))
    show()
    expect(feed.getState().rows[0].id).toBe('history-7')
  })
})
