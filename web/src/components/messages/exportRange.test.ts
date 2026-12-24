import { describe, it, expect, vi } from 'vitest'
import type { Message } from '@/types/nats'
import type { StreamPage } from '@/api/messages'
import { walkRange } from './exportRange'

function msg(seq: number): Message {
  return {
    sequence: seq,
    subject: 's',
    timestamp: 0,
    data_base64: '',
    data_size: 0,
    content_type: 'json',
  }
}

function fakeStream(total: number, pageSize: number) {
  const calls: number[] = []
  const fetchPage = async (startSeq: number): Promise<StreamPage> => {
    calls.push(startSeq)
    const page: Message[] = []
    for (let s = startSeq; s < startSeq + pageSize && s <= total; s++) page.push(msg(s))
    const lastSeq = page.length ? page[page.length - 1].sequence : startSeq
    const hasMore = lastSeq < total
    return { messages: page, has_more: hasMore, next_seq: hasMore ? lastSeq + 1 : 0, stream_first_seq: 1, stream_deleted: 0 }
  }
  return { fetchPage, calls }
}

function collect(fetchPage: (startSeq: number, signal?: AbortSignal) => Promise<StreamPage>, opts: { startSeq: number; limit: number; signal?: AbortSignal; onProgress?: (n: number) => void }) {
  const seqs: number[] = []
  const pages: number[] = []
  const result = walkRange(fetchPage, {
    ...opts,
    onPage: (messages) => {
      pages.push(messages.length)
      for (const m of messages) seqs.push(m.sequence)
    },
  })
  return result.then((r) => ({ ...r, seqs, pages }))
}

describe('walkRange', () => {
  it('hands over every page of the stream when under the limit', async () => {
    const { fetchPage } = fakeStream(12, 5)
    const r = await collect(fetchPage, { startSeq: 1, limit: 1000 })
    expect(r.seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(r.pages).toEqual([5, 5, 2])
    expect(r.count).toBe(12)
    expect(r.reachedEnd).toBe(true)
    expect(r.truncated).toBe(false)
    expect(r.aborted).toBe(false)
  })

  it('stops at the limit, clips the last page and marks truncated when more remain', async () => {
    const { fetchPage } = fakeStream(100, 10)
    const r = await collect(fetchPage, { startSeq: 1, limit: 25 })
    expect(r.count).toBe(25)
    expect(r.seqs[24]).toBe(25)
    expect(r.pages).toEqual([10, 10, 5])
    expect(r.reachedEnd).toBe(false)
    expect(r.truncated).toBe(true)
  })

  it('is not truncated when the end coincides with the limit', async () => {
    const { fetchPage } = fakeStream(20, 5)
    const r = await collect(fetchPage, { startSeq: 1, limit: 20 })
    expect(r.count).toBe(20)
    expect(r.reachedEnd).toBe(true)
    expect(r.truncated).toBe(false)
  })

  it('reports progress after each page, never beyond the limit', async () => {
    const { fetchPage } = fakeStream(12, 5)
    const onProgress = vi.fn()
    await collect(fetchPage, { startSeq: 1, limit: 1000, onProgress })
    expect(onProgress.mock.calls.map((c) => c[0])).toEqual([5, 10, 12])
  })

  it('honors an already-aborted signal (collects nothing)', async () => {
    const { fetchPage } = fakeStream(50, 10)
    const ctrl = new AbortController()
    ctrl.abort()
    const r = await collect(fetchPage, { startSeq: 1, limit: 1000, signal: ctrl.signal })
    expect(r.count).toBe(0)
    expect(r.aborted).toBe(true)
    expect(r.truncated).toBe(false)
  })

  it('starts paging from the given startSeq', async () => {
    const { fetchPage, calls } = fakeStream(30, 10)
    const r = await collect(fetchPage, { startSeq: 11, limit: 1000 })
    expect(calls[0]).toBe(11)
    expect(r.seqs[0]).toBe(11)
    expect(r.reachedEnd).toBe(true)
  })

  it('breaks out when has_more=true but next_seq makes no forward progress', async () => {
    let calls = 0
    const fetchPage = async (): Promise<StreamPage> => {
      calls++
      return { messages: [msg(1)], has_more: true, next_seq: 1, stream_first_seq: 1, stream_deleted: 0 }
    }
    const r = await collect(fetchPage, { startSeq: 1, limit: 1000 })
    expect(calls).toBe(1)
    expect(r.reachedEnd).toBe(true)
  })

  it('walks past windows the server scanned without a match', async () => {
    const pages: Record<number, StreamPage> = {
      1: { messages: [], has_more: true, next_seq: 5001, stream_first_seq: 1, stream_deleted: 0 },
      5001: { messages: [], has_more: true, next_seq: 10001, stream_first_seq: 1, stream_deleted: 0 },
      10001: { messages: [msg(10050)], has_more: false, next_seq: 0, stream_first_seq: 1, stream_deleted: 0 },
    }
    const r = await collect(async (startSeq) => pages[startSeq], { startSeq: 1, limit: 1000 })
    expect(r.seqs).toEqual([10050])
    expect(r.reachedEnd).toBe(true)
    expect(r.truncated).toBe(false)
  })

  it('keeps what was handed over when the abort lands between pages', async () => {
    const ctrl = new AbortController()
    let calls = 0
    const fetchPage = async (startSeq: number): Promise<StreamPage> => {
      calls++
      if (calls === 2) ctrl.abort()
      return { messages: [msg(startSeq)], has_more: true, next_seq: startSeq + 1, stream_first_seq: 1, stream_deleted: 0 }
    }
    const r = await collect(fetchPage, { startSeq: 1, limit: 1000, signal: ctrl.signal })
    expect(r.aborted).toBe(true)
    expect(r.count).toBeGreaterThan(0)
  })

  it('treats an abort that rejects an in-flight page fetch as a clean abort with the earlier pages kept', async () => {
    const ctrl = new AbortController()
    let calls = 0
    const fetchPage = async (startSeq: number): Promise<StreamPage> => {
      calls++
      if (calls === 3) {
        ctrl.abort()
        throw new DOMException('The operation was aborted', 'AbortError')
      }
      return { messages: [msg(startSeq), msg(startSeq + 1)], has_more: true, next_seq: startSeq + 2, stream_first_seq: 1, stream_deleted: 0 }
    }
    const r = await collect(fetchPage, { startSeq: 1, limit: 1000, signal: ctrl.signal })
    expect(r.aborted).toBe(true)
    expect(r.seqs).toEqual([1, 2, 3, 4])
    expect(r.count).toBe(4)
  })

  it('keeps the earlier pages when a later one cannot be read', async () => {
    const { fetchPage } = fakeStream(10, 2)
    let calls = 0
    const boom = new Error('stream not found')
    const r = await collect((seq) => (++calls === 3 ? Promise.reject(boom) : fetchPage(seq)), { startSeq: 1, limit: 100 })
    expect(r).toMatchObject({ count: 4, error: boom, aborted: false, truncated: false, reachedEnd: false })
    expect(r.seqs).toEqual([1, 2, 3, 4])
  })
})

interface FakeState {
  first: number
  gone: number[]
}

/** A stream of `last` messages, five a page; `before` changes it ahead of a page. */
function shrinkingStream(last: number, before: (call: number, stream: FakeState) => void) {
  const stream: FakeState = { first: 1, gone: [] }
  let calls = 0
  return async (from: number): Promise<StreamPage> => {
    before(++calls, stream)
    const messages: Message[] = []
    let seq = Math.max(from, stream.first)
    for (; seq <= last && messages.length < 5; seq++) if (!stream.gone.includes(seq)) messages.push(msg(seq))
    return {
      messages,
      has_more: seq <= last,
      next_seq: seq <= last ? seq : 0,
      stream_first_seq: stream.first,
      stream_deleted: stream.gone.filter((s) => s >= stream.first).length,
    }
  }
}

describe('walkRange over a stream that loses messages', () => {
  const all = { startSeq: 1, limit: 1000 }

  it('names the sequences that left the stream before they were read', async () => {
    const r = await collect(shrinkingStream(100, (call, s) => void (call === 3 && (s.first = 91))), all)
    expect(r.count).toBe(20)
    expect(r.lost).toEqual([{ from: 11, to: 90 }])
  })

  it('follows a stream that keeps dropping its oldest messages', async () => {
    const r = await collect(shrinkingStream(40, (call, s) => void (s.first = [1, 21, 31][call - 1] ?? s.first)), all)
    expect(r.lost).toEqual([{ from: 6, to: 20 }, { from: 26, to: 30 }])
  })

  it('sees a page whose own start went away while it was read', async () => {
    const page: StreamPage = { messages: [msg(2), msg(9)], has_more: false, next_seq: 0, stream_first_seq: 8, stream_deleted: 0 }
    const r = await collect(async () => page, all)
    expect(r.lost).toEqual([{ from: 1, to: 1 }, { from: 3, to: 7 }])
  })

  it('reports a stream emptied half way', async () => {
    const r = await collect(shrinkingStream(20, (call, s) => void (call === 2 && (s.first = 21))), all)
    expect(r).toMatchObject({ count: 5, lost: [{ from: 6, to: 20 }] })
  })

  it('takes no notice of messages deleted before the export', async () => {
    const r = await collect(shrinkingStream(20, (_call, s) => void (s.gone = [3, 4, 12])), all)
    expect(r).toMatchObject({ count: 17, lost: [], deleted: 0 })
  })

  it('counts the messages deleted in the middle meanwhile', async () => {
    const r = await collect(shrinkingStream(20, (call, s) => void (call === 2 && (s.gone = [8, 15, 16]))), all)
    expect(r).toMatchObject({ lost: [], deleted: 3 })
  })

  it('does not guess where a stream started when nobody knows', async () => {
    const r = await collect(shrinkingStream(20, (_call, s) => void (s.first = 11)), { startSeq: 0, limit: 1000 })
    expect(r).toMatchObject({ count: 10, lost: [] })
  })
})
