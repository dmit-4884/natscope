import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LiveStreamClient,
  useLiveStatsStore,
  useProtoReloadInvalidation,
  type LiveSessionLimits,
  type LiveBatchPayload,
  type LiveMessagePayload,
  type LiveStatsPayload,
} from '@/contexts/live'
import { usePageVisible } from '@/hooks/usePageVisible'
import { matchSubject } from '@/shared/domain/subjectMatch'
import { hasOwn } from '@/utils/hasOwn'
import type { LiveMessage, LiveMessageLimit, LiveStatus } from './messageListUtils'

interface Options {
  connectionId: string | null
  streamName: string | null
  subjects?: string[]
  enabled: boolean
  /** Messages per second of a stream feed; the server skips the rest and counts them. 0 shows every message. */
  maxDisplayRate?: number
  initialLimit: LiveMessageLimit
  /** Messages it refuses do not enter the feed. */
  accepts?: (message: LiveMessagePayload) => boolean
  globalStats?: boolean
  subjectLimits?: LiveSessionLimits
  exclude?: string[]
}

export interface LiveSubscription {
  liveMessages: LiveMessage[]
  liveLimit: LiveMessageLimit
  setLiveLimit: (limit: LiveMessageLimit) => void
  liveStatus: LiveStatus
  liveError: string | null
  isPaused: boolean
  togglePause: () => void
  newMessageIds: Set<string>
  clearMessages: () => void
  subjectCounts: Record<string, number>
  deniedSubjects: string[]
  msgPerSecond: number | undefined
  messagesDropped: number | undefined
  messagesReceived: number | undefined
  pausedCount: number
}

const MAX_COUNTED_SUBJECTS = 1000
const MIN_DRIP_MS = 50

interface Tally {
  carried: number
  session: number
  cleared: number
}

type Tallies = Record<'dropped' | 'received', Tally>

const freshTallies = (): Tallies => ({
  dropped: { carried: 0, session: 0, cleared: 0 },
  received: { carried: 0, session: 0, cleared: 0 },
})

const tallyTotal = (t: Tally) => t.carried + t.session - t.cleared

function carryTallies(t: Tallies): Tallies {
  return {
    dropped: { carried: tallyTotal(t.dropped), session: 0, cleared: 0 },
    received: { carried: tallyTotal(t.received), session: 0, cleared: 0 },
  }
}

function clearTallies(t: Tallies): Tallies {
  return {
    dropped: { carried: 0, session: t.dropped.session, cleared: t.dropped.session },
    received: { carried: 0, session: t.received.session, cleared: t.received.session },
  }
}

function toLiveMessage(msg: LiveMessagePayload): LiveMessage {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`
  return {
    ...msg,
    id,
    timestamp: msg.timestamp,
    decoded: msg.decoded ?? undefined,
    decodedType: msg.decoded_type ?? undefined,
    decodedAuto: msg.decoded_auto,
    decodedSourceId: msg.decoded_source_id,
    decodeError: msg.decode_error ?? undefined,
    decodeNotes: msg.decode_notes,
  }
}

/**
 * Lifecycle of one live subscription: connection, batch processing, FIFO cap,
 * stats, pause/resume.
 */
export function useLiveSubscription({
  connectionId,
  streamName,
  subjects,
  enabled,
  maxDisplayRate,
  initialLimit,
  accepts,
  globalStats = true,
  subjectLimits,
  exclude,
}: Options): LiveSubscription {
  const [liveMessages, setLiveMessages] = useState<LiveMessage[]>([])
  const [liveLimit, setLiveLimit] = useState<LiveMessageLimit>(initialLimit)
  const [liveStatus, setLiveStatus] = useState<LiveStatus>('disconnected')
  const [natsDown, setNatsDown] = useState(false)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [isPaused, setIsPaused] = useState(false)
  const [newMessageIds, setNewMessageIds] = useState<Set<string>>(new Set())
  const [subjectCounts, setSubjectCounts] = useState<Record<string, number>>({})
  const [deniedSubjects, setDeniedSubjects] = useState<string[]>([])
  const [msgPerSecond, setMsgPerSecond] = useState<number | undefined>(undefined)
  const [messagesDropped, setMessagesDropped] = useState<number | undefined>(undefined)
  const [messagesReceived, setMessagesReceived] = useState<number | undefined>(undefined)
  const talliesRef = useRef(freshTallies())
  const [pausedCount, setPausedCount] = useState(0)
  const [feedFor, setFeedFor] = useState(connectionId)
  if (feedFor !== connectionId) {
    setFeedFor(connectionId)
    setLiveMessages([])
    setSubjectCounts({})
    setNewMessageIds(new Set())
    setDeniedSubjects([])
  }

  const visible = usePageVisible()
  const active = enabled && visible
  const [client, setClient] = useState<LiveStreamClient | null>(null)
  const clientRef = useRef<LiveStreamClient | null>(null)
  useEffect(() => {
    clientRef.current = client
  }, [client])
  const liveLimitRef = useRef(liveLimit)
  const streamNameRef = useRef(streamName)
  const subjectsKey = subjects && subjects.length > 0 ? subjects.join('\n') : null
  const subjectsKeyRef = useRef(subjectsKey)
  const acceptsRef = useRef(accepts)
  const limitsKey = subjectLimits
    ? `${subjectLimits.maxPayloadBytes ?? ''}|${subjectLimits.maxDisplayRate ?? ''}|${(subjectLimits.exclude ?? []).join('\n')}`
    : ''
  const limitsRef = useRef(subjectLimits)
  const excludeRef = useRef(exclude)
  useEffect(() => {
    limitsRef.current = subjectLimits
  }, [subjectLimits])
  useEffect(() => {
    excludeRef.current = exclude
  }, [exclude])
  const setGlobalStats = useLiveStatsStore((s) => s.setStats)

  const maxDisplayRateRef = useRef(maxDisplayRate)
  const queueRef = useRef<LiveMessage[]>([])
  const dripTimerRef = useRef<ReturnType<typeof setTimeout>>()
  const resumingRef = useRef(false)
  const pausedRef = useRef(false)
  useEffect(() => {
    maxDisplayRateRef.current = maxDisplayRate
  }, [maxDisplayRate])

  // `client` is state, not a ref, so this hook runs again once the client exists.
  useProtoReloadInvalidation(client)

  useEffect(() => {
    liveLimitRef.current = liveLimit
  }, [liveLimit])
  useEffect(() => {
    streamNameRef.current = streamName
  }, [streamName])
  useEffect(() => {
    subjectsKeyRef.current = subjectsKey
    setDeniedSubjects([])
  }, [subjectsKey])
  useEffect(() => {
    acceptsRef.current = accepts
  }, [accepts])

  const highlightTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())
  const clearHighlights = useCallback(() => {
    highlightTimersRef.current.forEach(clearTimeout)
    highlightTimersRef.current.clear()
    setNewMessageIds((prev) => (prev.size === 0 ? prev : new Set()))
  }, [])

  const flush = useCallback((converted: LiveMessage[]) => {
    if (converted.length === 0) return
    const newIds = converted.slice(0, liveLimitRef.current).map((m) => m.id)

    setNewMessageIds((prev) => {
      const next = new Set(prev)
      newIds.forEach((id) => next.add(id))
      return next
    })

    setLiveMessages((prev) => {
      const updated = [...converted, ...prev]
      return updated.slice(0, liveLimitRef.current)
    })

    // Expire only this batch's ids after the highlight window, so the set can't
    // grow without bound under sustained traffic (a debounced clear-all never
    // fires while messages keep arriving).
    const timer = setTimeout(() => {
      highlightTimersRef.current.delete(timer)
      setNewMessageIds((prev) => {
        if (prev.size === 0) return prev
        const next = new Set(prev)
        newIds.forEach((id) => next.delete(id))
        return next
      })
    }, 800)
    highlightTimersRef.current.add(timer)
  }, [])

  const stopDrip = useCallback(() => {
    clearTimeout(dripTimerRef.current)
    dripTimerRef.current = undefined
    queueRef.current = []
  }, [])

  const flushQueue = useCallback(() => {
    const queued = queueRef.current
    stopDrip()
    flush(queued.reverse())
  }, [flush, stopDrip])

  // The server limits the rate and counts what it skips. This only spreads its bursts, about a second long, over time.
  const drip = useCallback(function next() {
    const rate = maxDisplayRateRef.current
    if (!rate || rate <= 0) {
      flushQueue()
      return
    }
    if (queueRef.current.length === 0) {
      dripTimerRef.current = undefined
      return
    }
    const step = Math.max(1000 / rate, MIN_DRIP_MS)
    flush(queueRef.current.splice(0, Math.ceil((queueRef.current.length * step) / 1000)).reverse())
    dripTimerRef.current = setTimeout(next, step)
  }, [flush, flushQueue])

  const processBatch = useCallback(
    (batch: LiveBatchPayload) => {
      const subjectMode = subjectsKeyRef.current !== null
      const muted = excludeRef.current ?? []
      const relevant = batch.messages.filter((msg) => {
        if (!subjectMode && msg.stream_name !== streamNameRef.current) return false
        if (muted.some((m) => matchSubject(msg.subject, m))) return false
        return acceptsRef.current?.(msg) ?? true
      })
      if (relevant.length === 0) return

      setSubjectCounts((prev) => {
        const next = { ...prev }
        for (const msg of relevant) {
          const known = hasOwn(next, msg.subject)
          if (known || Object.keys(next).length < MAX_COUNTED_SUBJECTS) {
            next[msg.subject] = (known ? next[msg.subject] : 0) + 1
          }
        }
        return next
      })

      const converted = relevant.map(toLiveMessage)
      const rate = maxDisplayRateRef.current

      if (!rate || rate <= 0 || resumingRef.current || subjectMode) {
        flush(converted.reverse())
        return
      }

      queueRef.current.push(...converted)
      if (!dripTimerRef.current) drip()
    },
    [flush, drip],
  )

  useEffect(() => {
    if (!connectionId || !active) return

    setLiveStatus('connecting')
    const liveClient = new LiveStreamClient(connectionId)
    if (pausedRef.current) liveClient.pause()

    liveClient.onConnected = () => {
      setLiveError(null)
      if (subjectsKeyRef.current) liveClient.subscribeSubjects(subjectsKeyRef.current.split('\n'), limitsRef.current)
      else if (streamNameRef.current) liveClient.subscribe(streamNameRef.current, { maxDisplayRate: maxDisplayRateRef.current })
    }
    liveClient.onSubscribed = () => {
      setLiveStatus('connected')
      setNatsDown(false)
      setLiveError(null)
    }
    liveClient.onBatch = processBatch
    liveClient.onStats = (payload: LiveStatsPayload) => {
      setMsgPerSecond(payload.msg_per_second)
      const tallies = talliesRef.current
      tallies.dropped.session = payload.messages_dropped
      tallies.received.session = payload.messages_received
      setMessagesDropped(tallyTotal(tallies.dropped))
      setMessagesReceived(tallyTotal(tallies.received))
      if (!globalStats) return
      setGlobalStats({
        messagesReceived: payload.messages_received,
        messagesDropped: payload.messages_dropped,
        msgPerSecond: payload.msg_per_second,
        isConnected: true,
      })
    }
    liveClient.onError = (payload) => {
      const denied = payload.access?.status === 'denied' ? payload.access.subject : null
      if (denied) {
        setDeniedSubjects((prev) => (prev.includes(denied) ? prev : [...prev, denied]))
        if (subjectsKeyRef.current) return
      }
      setLiveError(payload.message)
    }
    liveClient.onDisconnect = () => {
      setLiveStatus('disconnected')
      setNatsDown(false)
      setMsgPerSecond(undefined)
      if (globalStats) setGlobalStats(null)
    }
    liveClient.onReconnecting = () => setLiveStatus('reconnecting')
    liveClient.onBuffered = setPausedCount
    liveClient.onLink = (connected) => setNatsDown(!connected)

    setClient(liveClient)
    liveClient.connect()

    return () => {
      liveClient.disconnect()
      setClient(null)
      setMsgPerSecond(undefined)
      talliesRef.current = carryTallies(talliesRef.current)
      setPausedCount(0)
      stopDrip()
      clearHighlights()
    }
  }, [connectionId, active, processBatch, globalStats, setGlobalStats, clearHighlights, stopDrip])

  // A pause outlives the reconnect after the page was hidden, but not the subscription itself.
  useEffect(
    () => () => {
      pausedRef.current = false
      setIsPaused(false)
    },
    [connectionId, enabled],
  )

  // Subscribe / unsubscribe when stream changes on an open connection.
  useEffect(() => {
    if (!client || liveStatus === 'disconnected') return
    talliesRef.current = carryTallies(talliesRef.current)
    if (subjectsKey) client.subscribeSubjects(subjectsKey.split('\n'), limitsRef.current)
    else if (streamName) client.subscribe(streamName, { maxDisplayRate })
    else client.unsubscribe()
  }, [client, streamName, maxDisplayRate, subjectsKey, limitsKey, liveStatus])

  // Clear on stream change
  useEffect(() => {
    stopDrip()
    clearHighlights()
    setLiveMessages([])
  }, [streamName, stopDrip, clearHighlights])

  // Trim on limit change
  useEffect(() => {
    setLiveMessages((prev) => prev.slice(0, liveLimit))
  }, [liveLimit])

  const togglePause = useCallback(() => {
    if (!client) return
    if (isPaused) {
      resumingRef.current = true
      client.resume()
      resumingRef.current = false
      pausedRef.current = false
      setIsPaused(false)
    } else {
      client.pause()
      flushQueue()
      pausedRef.current = true
      setIsPaused(true)
    }
  }, [client, isPaused, flushQueue])

  const clearMessages = useCallback(() => {
    stopDrip()
    clientRef.current?.discardPaused()
    clearHighlights()
    setPausedCount(0)
    setLiveMessages([])
    setSubjectCounts({})
    talliesRef.current = clearTallies(talliesRef.current)
    setMessagesDropped((prev) => (prev === undefined ? prev : 0))
    setMessagesReceived((prev) => (prev === undefined ? prev : 0))
  }, [stopDrip, clearHighlights])

  const opening = !!connectionId && active && client === null && liveStatus === 'disconnected'
  const shownStatus = opening ? 'connecting' : natsDown && liveStatus === 'connected' ? 'reconnecting' : liveStatus

  return useMemo(
    () => ({
      liveMessages,
      liveLimit,
      setLiveLimit,
      liveStatus: shownStatus,
      liveError,
      isPaused,
      togglePause,
      newMessageIds,
      clearMessages,
      subjectCounts,
      deniedSubjects,
      msgPerSecond,
      messagesDropped,
      messagesReceived,
      pausedCount,
    }),
    [
      liveMessages,
      liveLimit,
      shownStatus,
      liveError,
      isPaused,
      togglePause,
      newMessageIds,
      clearMessages,
      subjectCounts,
      deniedSubjects,
      msgPerSecond,
      messagesDropped,
      messagesReceived,
      pausedCount,
    ],
  )
}
