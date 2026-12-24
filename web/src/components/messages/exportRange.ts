import type { SearchEvent, StreamPage } from '@/api/messages'
import type { Message } from '@/types/nats'

interface SequenceRange {
  from: number
  to: number
}

export interface WalkRangeResult {
  /** Number of messages handed to `onPage`. */
  count: number
  /** True when the stream was paged to its end (has_more became false). */
  reachedEnd: boolean
  /** True when the caller's AbortSignal fired, between pages or inside a page fetch. */
  aborted: boolean
  /** True when the walk stopped at the limit with more still available. */
  truncated: boolean
  /** Why a page could not be read, which ended the walk. */
  error?: unknown
  /** Sequences from startSeq on that left the front of the stream before the walk read them. */
  lost: SequenceRange[]
  /** Messages deleted from the middle of the stream during the walk, whether it had read them or not. */
  deleted: number
}

export interface WalkRangeOptions {
  /** Where the stream is known to start; 0 when it is not known. */
  startSeq: number
  /** Hard ceiling on the number of messages handed over. */
  limit: number
  signal?: AbortSignal
  /** Receives each page, already clipped to the limit, so callers can serialize it and let go of it. */
  onPage: (messages: Message[]) => void
  /** Called after each page with the running total handed over so far. */
  onProgress?: (count: number) => void
}

/** Sequences from `from` on that left the front of the stream before the page could read them. */
function lostBefore(page: StreamPage, from: number): SequenceRange[] {
  const lost: SequenceRange[] = []
  const end = page.stream_first_seq
  let next = from
  for (const { sequence } of page.messages) {
    if (sequence >= end) break
    if (sequence > next) lost.push({ from: next, to: sequence - 1 })
    next = sequence + 1
  }
  if (next < end) lost.push({ from: next, to: end - 1 })
  return lost
}

/**
 * Page forward from startSeq until end/limit/abort, handing every page over as it arrives. Pure over injected
 * `fetchPage` for testability. However the walk ends, the pages before that are already delivered: `truncated` is a stop
 * at the limit with more remaining, `aborted` one by the caller, `error` a page that could not be read.
 */
export async function walkRange(
  fetchPage: (startSeq: number, signal?: AbortSignal) => Promise<StreamPage>,
  opts: WalkRangeOptions,
): Promise<WalkRangeResult> {
  const { startSeq, limit, signal, onPage, onProgress } = opts
  const lost: SequenceRange[] = []
  let deleted = 0
  let wasDeleted: number | undefined
  let count = 0
  let seq = startSeq
  let reachedEnd = false
  const result = (rest: Partial<WalkRangeResult> = {}): WalkRangeResult => ({
    count,
    reachedEnd,
    aborted: false,
    truncated: false,
    lost,
    deleted,
    ...rest,
  })

  for (;;) {
    if (signal?.aborted) return result({ aborted: true })
    let page: StreamPage
    try {
      page = await fetchPage(seq, signal)
    } catch (error) {
      return result(signal?.aborted ? { aborted: true } : { error })
    }
    // Without a start to expect, the stream begins wherever it does.
    if (seq > 0) {
      for (const range of lostBefore(page, seq)) {
        const last = lost[lost.length - 1]
        if (last && last.to + 1 === range.from) last.to = range.to
        else lost.push(range)
      }
    }
    deleted += Math.max(0, page.stream_deleted - (wasDeleted ?? page.stream_deleted))
    wasDeleted = page.stream_deleted
    const taken = page.messages.slice(0, limit - count)
    if (taken.length > 0) onPage(taken)
    count += taken.length
    onProgress?.(count)

    // An empty page with has_more is normal: the server scans a bounded window per call. Only a cursor that does not
    // move forward ends the walk.
    reachedEnd = !page.has_more || page.next_seq <= seq
    if (reachedEnd || count >= limit) return result({ truncated: !reachedEnd || taken.length < page.messages.length })
    seq = page.next_seq
  }
}

export type SearchRun = (cursor: bigint | undefined, signal: AbortSignal) => AsyncIterable<SearchEvent>

/**
 * Searches forward, one run after another, until the end, the limit or an abort, and hands the matches over as they come.
 * A search does not say what left the stream meanwhile, so nothing counts as lost.
 */
export async function walkSearch(run: SearchRun, { limit, signal, onPage, onProgress }: Omit<WalkRangeOptions, 'startSeq'>): Promise<WalkRangeResult> {
  let count = 0
  let cursor: bigint | undefined
  const result = (rest: Partial<WalkRangeResult> = {}): WalkRangeResult => ({
    count,
    reachedEnd: false,
    aborted: false,
    truncated: false,
    lost: [],
    deleted: 0,
    ...rest,
  })
  try {
    for (;;) {
      // The run is over once the limit is reached: closing it stops the server.
      const running = new AbortController()
      const stop = () => running.abort()
      signal?.addEventListener('abort', stop)
      try {
        signal?.throwIfAborted()
        let next: bigint | undefined
        for await (const event of run(cursor, running.signal)) {
          if (event.kind === 'done') next = event.done.next_seq
          if (event.kind !== 'matches') continue
          const taken = event.messages.slice(0, limit - count)
          onPage(taken)
          count += taken.length
          onProgress?.(count)
          if (taken.length < event.messages.length) return result({ truncated: true })
        }
        if (next === undefined) return result({ reachedEnd: true })
        if (count >= limit) return result({ truncated: true })
        cursor = next
      } finally {
        signal?.removeEventListener('abort', stop)
        stop()
      }
    }
  } catch (error) {
    return result(signal?.aborted ? { aborted: true } : { error })
  }
}
