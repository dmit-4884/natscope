import { useEffect, useRef, useState } from 'react'
import { Code } from '@connectrpc/connect'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import * as api from '@/api/management'
import { getErrorMessage, getErrorReason, isErrorCode } from '@/api/errors'
import { liveBrowser } from '@/contexts/live'
import { usePageVisible } from '@/hooks/usePageVisible'
import type { KVChange } from '@/types/management'
import { kvKeys } from './kvKeys'
import { changeKeyLists } from './useKVKeys'

export type KVWatchStatus = 'off' | 'starting' | 'live' | 'offline' | 'reconnecting' | 'stopped'

/** The watch did not run for a while before this time, so changes may be missing here. */
export interface WatchGap {
  until: number
}

export type WatchedChange = KVChange | WatchGap

export const isGap = (change: WatchedChange): change is WatchGap => 'until' in change

const MAX_CHANGES = 200
const BUCKET_REFRESH_MS = 5_000
/** A list of a large bucket takes NATS a moment, and in a busy one there is always a reason to read it again. */
const LISTS_REREAD_MS = 5_000
const TOTALS_REREAD_MS = 30_000
const RETRY_FIRST_MS = 1_000
const RETRY_MAX_MS = 15_000
const FINAL_CODES = [Code.NotFound, Code.PermissionDenied, Code.InvalidArgument, Code.FailedPrecondition, Code.Unauthenticated]
/** The browser has a few live views, and other tabs hold them. */
const PLACE_REASONS = ['LIVE_TOO_MANY', 'LIVE_TAKEN_OVER']
const NO_CHANGES: WatchedChange[] = []

/** The attempt of a state whose watch has ended. */
const STALE = -1

interface WatchState {
  /** What is watched. The changes outlive a reconnect, but not another bucket or pattern. */
  scope: string
  attempt: number
  status: 'live' | 'offline' | 'reconnecting' | 'stopped'
  error?: string
  /** Other tabs are live instead; a restart takes the place of one. */
  crowdedOut?: boolean
  changes: WatchedChange[]
}

function isFinal(err: unknown): boolean {
  return FINAL_CODES.some((code) => isErrorCode(err, code))
}

/** Reads again what the page shows of a bucket: it may have changed without a word. */
function rereadBucket(queryClient: QueryClient, connectionId: string, bucket: string) {
  for (const queryKey of [
    kvKeys.lists(connectionId, bucket),
    kvKeys.entries(connectionId, bucket),
    kvKeys.histories(connectionId, bucket),
    kvKeys.bucket(connectionId, bucket),
  ]) {
    void queryClient.invalidateQueries({ queryKey })
  }
}

/** Follows the changes of the keys that match `filter`, a NATS pattern or ''. Stops while the tab is hidden. */
export function useKVWatch(connectionId: string | undefined, bucket: string | undefined, filter: string, enabled: boolean) {
  const queryClient = useQueryClient()
  const visible = usePageVisible()
  const on = enabled && visible
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<WatchState | null>(null)
  const failuresRef = useRef(0)
  const takeOverRef = useRef(false)
  const scope = `${connectionId}|${bucket}|${filter}`

  useEffect(() => {
    if (!enabled) setState(null)
  }, [enabled])

  useEffect(() => {
    if (!on || !connectionId || !bucket) return
    const scope = `${connectionId}|${bucket}|${filter}`
    const controller = new AbortController()
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let rereadTimer: ReturnType<typeof setTimeout> | undefined
    let bucketRefreshedAt = 0
    let listsReadAt = Date.now()
    let rereadDue = Infinity
    const update = (next: (changes: WatchedChange[]) => Omit<WatchState, 'scope' | 'attempt'>) =>
      setState((prev) => ({ scope, attempt, ...next(prev?.scope === scope ? prev.changes : NO_CHANGES) }))
    const reconnect = (error: string) => {
      failuresRef.current += 1
      const delay = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (failuresRef.current - 1))
      update((changes) => ({ status: 'reconnecting', error, changes }))
      retryTimer = setTimeout(() => setAttempt((n) => n + 1), delay)
    }
    const rereadLists = (spacingMs: number) => {
      const due = listsReadAt + spacingMs
      if (due >= rereadDue) return
      rereadDue = due
      clearTimeout(rereadTimer)
      rereadTimer = setTimeout(() => {
        listsReadAt = Date.now()
        rereadDue = Infinity
        void queryClient.invalidateQueries({ queryKey: kvKeys.lists(connectionId, bucket) })
      }, Math.max(0, due - Date.now()))
    }
    const apply = (changes: KVChange[]) => {
      if (!changeKeyLists(queryClient, connectionId, bucket, changes)) rereadLists(TOTALS_REREAD_MS)
      // An answer on its way may be older than these changes.
      if (queryClient.isFetching({ queryKey: kvKeys.lists(connectionId, bucket) }) > 0) rereadLists(LISTS_REREAD_MS)
      for (const key of new Set(changes.map((c) => c.key))) {
        void queryClient.invalidateQueries({ queryKey: kvKeys.key(connectionId, bucket, key) })
        void queryClient.invalidateQueries({ queryKey: kvKeys.history(connectionId, bucket, key) })
      }
      if (Date.now() - bucketRefreshedAt < BUCKET_REFRESH_MS) return
      bucketRefreshedAt = Date.now()
      void queryClient.invalidateQueries({ queryKey: kvKeys.bucket(connectionId, bucket) })
    }

    void (async () => {
      try {
        let isRunning = false
        const browser = liveBrowser(takeOverRef.current)
        takeOverRef.current = false
        for await (const frame of api.watchKV(connectionId, bucket, filter, controller.signal, browser)) {
          const isBack = !isRunning && !frame.offline
          if (isBack) {
            isRunning = true
            failuresRef.current = 0
            listsReadAt = Date.now()
          }
          if (isBack || frame.reread) rereadBucket(queryClient, connectionId, bucket)
          if (frame.offline) isRunning = false
          update((changes) => {
            const known = isBack && changes.length > 0 && !isGap(changes[0]) ? [{ until: Date.now() }, ...changes] : changes
            return { status: frame.offline ? 'offline' : 'live', changes: [...[...frame.changes].reverse(), ...known].slice(0, MAX_CHANGES) }
          })
          if (frame.changes.length > 0) apply(frame.changes)
        }
        if (!controller.signal.aborted) reconnect('The watch ended')
      } catch (err) {
        if (controller.signal.aborted) return
        if (PLACE_REASONS.includes(getErrorReason(err) ?? '')) {
          update((changes) => ({ status: 'stopped', crowdedOut: true, error: getErrorMessage(err), changes }))
        } else if (isFinal(err)) {
          update((changes) => ({ status: 'stopped', error: getErrorMessage(err), changes }))
          rereadBucket(queryClient, connectionId, bucket)
        } else reconnect(getErrorMessage(err))
      }
    })()
    return () => {
      controller.abort()
      clearTimeout(retryTimer)
      clearTimeout(rereadTimer)
      setState((prev) => prev && { ...prev, attempt: STALE })
    }
  }, [on, connectionId, bucket, filter, attempt, queryClient])

  const known = state?.scope === scope ? state : null
  const current = on && known?.attempt === attempt ? known : null
  const status: KVWatchStatus = !on ? 'off' : current?.status ?? 'starting'
  return {
    status,
    error: current?.error,
    crowdedOut: current?.crowdedOut ?? false,
    /** Newest first. */
    changes: known?.changes ?? NO_CHANGES,
    restart: () => {
      takeOverRef.current = true
      setAttempt((n) => n + 1)
    },
  }
}
