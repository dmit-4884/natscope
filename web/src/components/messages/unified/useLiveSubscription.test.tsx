import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLayoutEffect } from 'react'
import { act, renderHook } from '@testing-library/react'
import type { LiveBatchPayload, LiveErrorPayload, LiveMessagePayload, LiveStatsPayload } from '@/contexts/live'
import { useLiveSubscription } from './useLiveSubscription'

const { clients, setStats } = vi.hoisted(() => ({ clients: [] as FakeClient[], setStats: vi.fn() }))

interface FakeClient {
  deliver: (payload: LiveBatchPayload) => void
  onSubscribed?: () => void
  onError?: (payload: LiveErrorPayload) => void
  onStats?: (payload: LiveStatsPayload) => void
  onBuffered?: (count: number) => void
  onLink?: (connected: boolean) => void
  subscribe: ReturnType<typeof vi.fn>
  subscribeSubjects: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}

vi.mock('@/contexts/live', () => {
  class LiveStreamClient {
    onConnected?: () => void
    onSubscribed?: () => void
    onBatch?: (payload: LiveBatchPayload) => void
    onStats?: (payload: LiveStatsPayload) => void
    onError?: (payload: LiveErrorPayload) => void
    onDisconnect?: () => void
    onReconnecting?: () => void
    onLink?: (connected: boolean) => void
    onBuffered?: (count: number) => void
    paused: LiveBatchPayload[] | null = null
    subscribe = vi.fn()
    subscribeSubjects = vi.fn()
    unsubscribe = vi.fn()
    disconnect = vi.fn()
    constructor() {
      clients.push(this)
    }
    connect() {
      this.onConnected?.()
    }
    pause() {
      this.paused = []
    }
    resume() {
      const buffered = this.paused ?? []
      this.paused = null
      buffered.forEach((b) => this.onBatch?.(b))
    }
    discardPaused() {
      if (this.paused) this.paused = []
      this.onBuffered?.(0)
    }
    deliver(payload: LiveBatchPayload) {
      if (this.paused) this.paused.push(payload)
      else this.onBatch?.(payload)
    }
  }
  const statsState = { setStats }
  return {
    LiveStreamClient,
    useLiveStatsStore: (selector: (s: typeof statsState) => unknown) => selector(statsState),
    useProtoReloadInvalidation: () => {},
  }
})

const STREAM = 'ORDERS'

function message(seq: number): LiveMessagePayload {
  return { stream_name: STREAM, subject: `ORDERS.${seq}`, sequence: seq, timestamp: seq, data_base64: '', data_size: 0 }
}

function deliver(...seqs: number[]) {
  act(() => clients[clients.length - 1]?.deliver({ messages: seqs.map(message), count: seqs.length }))
}

function render(maxDisplayRate: number) {
  return renderHook(() =>
    useLiveSubscription({ connectionId: 'conn-1', streamName: STREAM, enabled: true, maxDisplayRate, initialLimit: 100 }),
  )
}

const sequences = (result: { current: ReturnType<typeof useLiveSubscription> }) =>
  result.current.liveMessages.map((m) => m.sequence)

describe('useLiveSubscription display rate', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clients.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('releases a burst one message at a time at the configured rate', () => {
    const { result } = render(5)

    deliver(1, 2, 3)
    expect(sequences(result)).toEqual([1])

    act(() => vi.advanceTimersByTime(199))
    expect(sequences(result)).toEqual([1])

    act(() => vi.advanceTimersByTime(1))
    expect(sequences(result)).toEqual([2, 1])

    act(() => vi.advanceTimersByTime(200))
    expect(sequences(result)).toEqual([3, 2, 1])
  })

  it('spaces a message that arrives right after the previous one', () => {
    const { result } = render(5)

    deliver(1)
    act(() => vi.advanceTimersByTime(50))
    deliver(2)
    expect(sequences(result)).toEqual([1])

    act(() => vi.advanceTimersByTime(150))
    expect(sequences(result)).toEqual([2, 1])
  })

  it('shows every message the server lets through, faster when more than a second of them waits', () => {
    const { result } = render(2)

    deliver(1, 2, 3, 4, 5)
    expect(sequences(result)).toEqual([3, 2, 1])
    act(() => vi.advanceTimersByTime(1000))

    expect(sequences(result)).toEqual([5, 4, 3, 2, 1])
  })

  it('keeps up with a high rate', () => {
    const { result } = render(1000)

    deliver(...Array.from({ length: 100 }, (_, i) => i + 1))
    act(() => vi.advanceTimersByTime(1000))
    const shown = result.current.liveMessages.length
    expect(shown).toBeGreaterThan(50)
    act(() => vi.advanceTimersByTime(4000))
    expect(result.current.liveMessages).toHaveLength(100)
  })

  it('asks the server for the new rate when it changes', () => {
    const { rerender } = renderHook(
      ({ rate }) => useLiveSubscription({ connectionId: 'conn-1', streamName: STREAM, enabled: true, maxDisplayRate: rate, initialLimit: 100 }),
      { initialProps: { rate: 1 } },
    )
    const [client] = clients
    expect(client.subscribe).toHaveBeenLastCalledWith(STREAM, { maxDisplayRate: 1 })

    rerender({ rate: 0 })
    expect(client.subscribe).toHaveBeenLastCalledWith(STREAM, { maxDisplayRate: 0 })
  })

  it('forgets highlights when the feed is cleared or stops before they expire', () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useLiveSubscription({ connectionId: 'conn-1', streamName: STREAM, enabled, maxDisplayRate: 0, initialLimit: 25 }),
      { initialProps: { enabled: true } },
    )
    deliver(...Array.from({ length: 30 }, (_, i) => i + 1))
    expect(result.current.newMessageIds.size).toBe(25)
    act(() => result.current.clearMessages())
    expect(result.current.newMessageIds.size).toBe(0)

    deliver(31)
    expect(result.current.newMessageIds.size).toBe(1)
    rerender({ enabled: false })
    expect(result.current.newMessageIds.size).toBe(0)
  })

  it('shows queued messages at once when paused and replays the paused buffer on resume', () => {
    const { result } = render(5)

    deliver(1, 2, 3)
    act(() => result.current.togglePause())
    expect(sequences(result)).toEqual([3, 2, 1])

    deliver(4, 5)
    act(() => vi.advanceTimersByTime(1000))
    expect(sequences(result)).toEqual([3, 2, 1])

    act(() => result.current.togglePause())
    expect(sequences(result)).toEqual([5, 4, 3, 2, 1])
  })

  it('clears what waits while paused along with the feed', () => {
    const { result } = render(0)
    act(() => result.current.togglePause())
    deliver(1, 2)

    act(() => result.current.clearMessages())
    expect(result.current.pausedCount).toBe(0)
    act(() => result.current.togglePause())
    expect(sequences(result)).toEqual([])
  })

  it('flushes every batch without a display rate, newest first', () => {
    const { result } = render(0)

    deliver(1, 2, 3)
    deliver(4, 5)

    expect(sequences(result)).toEqual([5, 4, 3, 2, 1])
  })
})

describe('useLiveSubscription subjects', () => {
  beforeEach(() => {
    clients.length = 0
  })

  function renderSubjects(subjects: string[]) {
    return renderHook(
      ({ list }) =>
        useLiveSubscription({ connectionId: 'conn-1', streamName: null, subjects: list, enabled: true, initialLimit: 100 }),
      { initialProps: { list: subjects } },
    )
  }

  const core = (subject: string): LiveMessagePayload => ({
    stream_name: '',
    subject,
    timestamp: 1,
    data_base64: '',
    data_size: 0,
    reply: '_INBOX.1',
  })

  it('subscribes to the subjects and keeps messages from no stream', () => {
    const { result } = renderSubjects(['orders.>', 'audit.*'])
    const client = clients[clients.length - 1]

    expect(client.subscribeSubjects).toHaveBeenCalledWith(['orders.>', 'audit.*'], undefined)
    expect(client.subscribe).not.toHaveBeenCalled()

    act(() => client.deliver({ messages: [core('orders.new')], count: 1 }))
    expect(result.current.liveMessages.map((m) => m.subject)).toEqual(['orders.new'])
    expect(result.current.liveMessages[0].reply).toBe('_INBOX.1')
  })

  it('drops the messages of the previous connection from the first render on another one', () => {
    const seen: number[] = []
    const { rerender } = renderHook(
      ({ conn }: { conn: string }) => {
        const live = useLiveSubscription({ connectionId: conn, streamName: null, subjects: ['>'], enabled: true, initialLimit: 100 })
        useLayoutEffect(() => {
          seen.push(live.liveMessages.length)
        })
        return live
      },
      { initialProps: { conn: 'conn-1' } },
    )
    act(() => clients[clients.length - 1].deliver({ messages: [core('orders.new')], count: 1 }))
    seen.length = 0

    rerender({ conn: 'conn-2' })

    expect(seen[0]).toBe(0)
  })

  it('reads as connecting from the first render once it is turned on', () => {
    const seen: string[] = []
    renderHook(() => {
      const live = useLiveSubscription({ connectionId: 'conn-1', streamName: 'ORDERS', enabled: true, initialLimit: 100 })
      seen.push(live.liveStatus)
      return live
    })

    expect(seen[0]).toBe('connecting')
  })

  it('calls the subscription live only once the server answers', () => {
    const { result } = renderSubjects(['>'])
    const client = clients[clients.length - 1]
    expect(result.current.liveStatus).toBe('connecting')

    act(() => client.onSubscribed?.())
    expect(result.current.liveStatus).toBe('connected')
  })

  it('counts every received message per subject', () => {
    const { result } = renderSubjects(['>'])
    const client = clients[clients.length - 1]

    act(() => client.deliver({ messages: [core('a'), core('b'), core('a')], count: 3 }))

    expect(result.current.subjectCounts).toEqual({ a: 2, b: 1 })
  })

  it('collects denied subjects instead of raising an error, and forgets them on a new subscription', () => {
    const { result, rerender } = renderSubjects(['open.>', 'secret.>'])
    const client = clients[clients.length - 1]

    act(() =>
      client.onError?.({
        message: 'no permission to subscribe to "secret.>"',
        code: 'SUBSCRIBE_PERMISSION_DENIED',
        access: { status: 'denied', operation: 'subscribe', subject: 'secret.>' },
      }),
    )
    expect(result.current.deniedSubjects).toEqual(['secret.>'])
    expect(result.current.liveError).toBeNull()

    rerender({ list: ['open.>'] })
    expect(client.subscribeSubjects).toHaveBeenLastCalledWith(['open.>'], undefined)
    expect(result.current.deniedSubjects).toEqual([])
  })

  it('passes the session limits to the subject subscription', () => {
    renderHook(() =>
      useLiveSubscription({
        connectionId: 'conn-1',
        streamName: null,
        subjects: ['>'],
        enabled: true,
        initialLimit: 100,
        subjectLimits: { maxPayloadBytes: 65536, maxDisplayRate: 5 },
      }),
    )
    expect(clients[clients.length - 1].subscribeSubjects).toHaveBeenCalledWith(['>'], { maxPayloadBytes: 65536, maxDisplayRate: 5 })
  })

  it('leaves muted subjects out of the feed and the counters', () => {
    const { result } = renderHook(() =>
      useLiveSubscription({ connectionId: 'conn-1', streamName: null, subjects: ['>'], enabled: true, initialLimit: 100, exclude: ['metrics.>'] }),
    )
    const client = clients[clients.length - 1]

    act(() => client.deliver({ messages: [core('metrics.cpu'), core('orders.new'), core('metrics.mem')], count: 3 }))

    expect(result.current.liveMessages.map((m) => m.subject)).toEqual(['orders.new'])
    expect(result.current.subjectCounts).toEqual({ 'orders.new': 1 })
  })

  it('reports messages the server skipped and messages waiting while paused', () => {
    const { result } = renderHook(() =>
      useLiveSubscription({ connectionId: 'conn-1', streamName: null, subjects: ['>'], enabled: true, initialLimit: 100, globalStats: false }),
    )
    const client = clients[clients.length - 1]

    act(() => client.onStats?.({ messages_received: 20, messages_dropped: 4, msg_per_second: 2 }))
    act(() => client.onBuffered?.(7))

    expect(result.current.messagesDropped).toBe(4)
    expect(result.current.pausedCount).toBe(7)
  })

  it('takes the received count from the server, across a restart, and clears it with the feed', () => {
    const { result, rerender } = renderHook(
      ({ rate }) =>
        useLiveSubscription({
          connectionId: 'conn-1',
          streamName: null,
          subjects: ['>'],
          enabled: true,
          initialLimit: 100,
          globalStats: false,
          subjectLimits: { maxDisplayRate: rate },
        }),
      { initialProps: { rate: 5 } },
    )
    const client = clients[clients.length - 1]
    act(() => client.onStats?.({ messages_received: 800_000, messages_dropped: 500_000, msg_per_second: 20_000 }))
    expect(result.current.messagesReceived).toBe(800_000)

    rerender({ rate: 10 })
    act(() => client.onStats?.({ messages_received: 10, messages_dropped: 3, msg_per_second: 2 }))
    expect(result.current.messagesReceived).toBe(800_010)

    act(() => result.current.clearMessages())
    expect(result.current.messagesReceived).toBe(0)
    act(() => client.onStats?.({ messages_received: 25, messages_dropped: 3, msg_per_second: 2 }))
    expect(result.current.messagesReceived).toBe(15)
  })

  it('lets go of its connection while the page is hidden and goes on counting once it is shown', () => {
    let visibility: DocumentVisibilityState = 'visible'
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    const setVisibility = (next: DocumentVisibilityState) => {
      visibility = next
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      const { result } = renderHook(() =>
        useLiveSubscription({ connectionId: 'conn-1', streamName: null, subjects: ['>'], enabled: true, initialLimit: 100, globalStats: false }),
      )
      const first = clients[clients.length - 1]
      act(() => first.onStats?.({ messages_received: 100, messages_dropped: 4, msg_per_second: 10 }))

      act(() => setVisibility('hidden'))
      expect(first.disconnect).toHaveBeenCalled()
      expect(result.current.messagesReceived).toBe(100)

      act(() => setVisibility('visible'))
      const second = clients[clients.length - 1]
      expect(second).not.toBe(first)
      act(() => second.onStats?.({ messages_received: 5, messages_dropped: 1, msg_per_second: 10 }))
      expect(result.current.messagesReceived).toBe(105)
      expect(result.current.messagesDropped).toBe(5)
    } finally {
      spy.mockRestore()
    }
  })

  it('stays paused after the page was hidden, and starts unpaused when turned on again', () => {
    let visibility: DocumentVisibilityState = 'visible'
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    const setVisibility = (next: DocumentVisibilityState) => {
      visibility = next
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      const { result, rerender } = renderHook(
        ({ enabled }) => useLiveSubscription({ connectionId: 'conn-1', streamName: STREAM, enabled, initialLimit: 100 }),
        { initialProps: { enabled: true } },
      )
      deliver(1)
      act(() => result.current.togglePause())
      act(() => setVisibility('hidden'))
      act(() => setVisibility('visible'))

      deliver(2)
      expect(result.current.isPaused).toBe(true)
      expect(sequences(result)).toEqual([1])
      act(() => result.current.togglePause())
      expect(sequences(result)).toEqual([2, 1])

      act(() => result.current.togglePause())
      rerender({ enabled: false })
      rerender({ enabled: true })
      expect(result.current.isPaused).toBe(false)
      deliver(3)
      expect(sequences(result)).toEqual([3, 2, 1])
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps counting skipped messages when the subscription restarts', () => {
    const { result, rerender } = renderHook(
      ({ rate }) =>
        useLiveSubscription({
          connectionId: 'conn-1',
          streamName: null,
          subjects: ['>'],
          enabled: true,
          initialLimit: 100,
          globalStats: false,
          subjectLimits: { maxDisplayRate: rate },
        }),
      { initialProps: { rate: 5 } },
    )
    const client = clients[clients.length - 1]
    act(() => client.onStats?.({ messages_received: 900, messages_dropped: 500, msg_per_second: 90 }))

    rerender({ rate: 10 })
    expect(result.current.messagesDropped).toBe(500)

    act(() => client.onStats?.({ messages_received: 10, messages_dropped: 3, msg_per_second: 2 }))
    expect(result.current.messagesDropped).toBe(503)
  })

  it('shows the subscription reconnecting while NATS is down and keeps its skipped count', () => {
    const { result } = renderHook(() =>
      useLiveSubscription({ connectionId: 'conn-1', streamName: null, subjects: ['>'], enabled: true, initialLimit: 100, globalStats: false }),
    )
    const client = clients[clients.length - 1]
    act(() => client.onSubscribed?.())
    act(() => client.onStats?.({ messages_received: 40, messages_dropped: 6, msg_per_second: 1 }))

    act(() => client.onLink?.(false))
    expect(result.current.liveStatus).toBe('reconnecting')
    act(() => client.onLink?.(true))
    expect(result.current.liveStatus).toBe('connected')

    act(() => client.onStats?.({ messages_received: 41, messages_dropped: 6, msg_per_second: 1 }))
    expect(result.current.messagesDropped).toBe(6)
  })

  it('keeps Clear the same function when the subscription starts, so a reset keyed on it does not fire', () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useLiveSubscription({ connectionId: 'conn-1', streamName: null, subjects: ['>'], enabled, initialLimit: 100 }),
      { initialProps: { enabled: false } },
    )
    const before = result.current.clearMessages

    rerender({ enabled: true })

    expect(result.current.clearMessages).toBe(before)
  })

  it('clears the skipped count with the feed', () => {
    const { result } = renderHook(() =>
      useLiveSubscription({ connectionId: 'conn-1', streamName: null, subjects: ['>'], enabled: true, initialLimit: 100, globalStats: false }),
    )
    const client = clients[clients.length - 1]
    act(() => client.onStats?.({ messages_received: 50, messages_dropped: 12, msg_per_second: 5 }))

    act(() => result.current.clearMessages())
    expect(result.current.messagesDropped).toBe(0)

    act(() => client.onStats?.({ messages_received: 60, messages_dropped: 15, msg_per_second: 5 }))
    expect(result.current.messagesDropped).toBe(3)
  })

  it('keeps its own message rate and leaves the shared stream stats alone', () => {
    setStats.mockClear()
    const { result } = renderHook(() =>
      useLiveSubscription({
        connectionId: 'conn-1',
        streamName: null,
        subjects: ['>'],
        enabled: true,
        initialLimit: 100,
        globalStats: false,
      }),
    )
    const client = clients[clients.length - 1]

    act(() => client.onStats?.({ messages_received: 10, messages_dropped: 0, msg_per_second: 7 }))

    expect(result.current.msgPerSecond).toBe(7)
    expect(setStats).not.toHaveBeenCalled()
  })
})

describe('useLiveSubscription subject sessions and the server', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    clients.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const core = (subject: string): LiveMessagePayload => ({ stream_name: '', subject, timestamp: 1, data_base64: '', data_size: 0 })

  it('reopens the subscription with the muted subjects so the server leaves them out', () => {
    const { rerender } = renderHook(
      ({ exclude }) =>
        useLiveSubscription({
          connectionId: 'conn-1',
          streamName: null,
          subjects: ['>'],
          enabled: true,
          initialLimit: 100,
          subjectLimits: { maxDisplayRate: 10, exclude },
        }),
      { initialProps: { exclude: [] as string[] } },
    )

    rerender({ exclude: ['metrics.>'] })

    expect(clients[clients.length - 1].subscribeSubjects).toHaveBeenLastCalledWith(['>'], { maxDisplayRate: 10, exclude: ['metrics.>'] })
  })

  it('shows what the server sends at once, as the server applies the display rate', () => {
    const { result } = renderHook(() =>
      useLiveSubscription({
        connectionId: 'conn-1',
        streamName: null,
        subjects: ['>'],
        enabled: true,
        initialLimit: 100,
        maxDisplayRate: 1,
        subjectLimits: { maxDisplayRate: 1 },
      }),
    )

    act(() => clients[clients.length - 1].deliver({ messages: [core('a'), core('b'), core('c')], count: 3 }))

    expect(result.current.liveMessages).toHaveLength(3)
  })
})
