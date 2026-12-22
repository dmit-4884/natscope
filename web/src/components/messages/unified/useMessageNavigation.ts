import { useCallback, useEffect, useRef, useState } from 'react'
import { Code } from '@connectrpc/connect'
import { getMessage, getMessages } from '@/api/messages'
import { isAddressable } from '@/shared/domain/sequence'
import type { SelectedMessage } from '@/types/messages'
import type { NavQuery } from '@/stores/streamTabState/messagesViewStore'
import { toast } from '@/utils/toast'
import { getErrorMessage, isErrorCode } from '@/api/errors'
import { resolveNavTarget, type NavTarget, type VisualDirection } from './navTarget'
import { toSelectedHistoryMessage } from './selectedMessage'

export interface UseMessageNavigationOptions {
  streamName: string | null
  connectionId: string | null
  selectedMessage: SelectedMessage | null
  /** Query context published by UnifiedMessageList; undefined until the
   *  list has mounted once for this scope — fall back to backward/unfiltered. */
  navQuery: NavQuery | undefined
  onSelectMessage: (msg: SelectedMessage | null) => void
  /** Attach the document-level ArrowUp/ArrowDown listener (viewer visible). */
  keyboardEnabled: boolean
}

export interface MessageNavigation {
  goPrev: () => void
  goNext: () => void
  /** False when the selected message has no stream sequence (live core_nats). */
  canNavigate: boolean
  prevDisabled: boolean
  nextDisabled: boolean
  prevLoading: boolean
  nextLoading: boolean
}

function neighbourMatch(matches: number[], sequence: number, visual: VisualDirection, direction: 'forward' | 'backward'): number {
  const at = matches.indexOf(sequence)
  if (at >= 0) return at + (visual === 'up' ? -1 : 1)
  const listedAfter = (seq: number) => (direction === 'backward' ? seq < sequence : seq > sequence)
  const firstAfter = matches.findIndex(listedAfter)
  if (visual === 'down') return firstAfter
  return (firstAfter < 0 ? matches.length : firstAfter) - 1
}

async function firstStoredMatch(
  connectionId: string,
  streamName: string,
  matches: number[],
  from: number,
  step: number,
  signal: AbortSignal,
) {
  for (let i = from; i >= 0 && i < matches.length; i += step) {
    try {
      return await getMessage(connectionId, streamName, matches[i], signal)
    } catch (err) {
      if (!isErrorCode(err, Code.NotFound)) throw err
    }
  }
  return undefined
}

/**
 * The next stored message from `target` on. A page without a message is no end: the server reads a bounded part of the
 * stream per call and says where to go on.
 */
async function nextStoredMessage(
  connectionId: string,
  streamName: string,
  { startSeq, apiDirection }: NavTarget,
  subjectFilter: string | undefined,
  signal: AbortSignal,
) {
  let cursor = startSeq
  for (;;) {
    const page = await getMessages(
      streamName,
      { connection_id: connectionId, start_seq: cursor, direction: apiDirection, limit: 1, subject_filter: subjectFilter },
      signal,
    )
    if (page.messages.length > 0) return page.messages[0]
    const advances = apiDirection === 'forward' ? page.next_seq > cursor : page.next_seq < cursor && page.next_seq > 0
    if (!page.has_more || !advances) return undefined
    cursor = page.next_seq
  }
}

/**
 * Pure-API prev/next stepping from the detail panel: a listMessages(limit=1)
 * walk per press, mapped from visual direction to sequence by the list's
 * direction. The loaded list is never consulted, so navigation works past
 * page boundaries and identically for both fetch policies (direct/consumer —
 * a server-side concern).
 */
const SLOW_STEP_MS = 200

export function useMessageNavigation({
  streamName,
  connectionId,
  selectedMessage,
  navQuery,
  onSelectMessage,
  keyboardEnabled,
}: UseMessageNavigationOptions): MessageNavigation {
  const [loadingDir, setLoadingDir] = useState<VisualDirection | null>(null)
  const [edges, setEdges] = useState<Record<VisualDirection, boolean>>({ up: false, down: false })

  const sequence = selectedMessage?.sequence
  const canNavigate = !!streamName && !!connectionId && sequence != null && sequence > 0 && isAddressable(sequence)

  const selectedId = selectedMessage?.id ?? null
  const matchesKey = navQuery?.sequences?.join(',')
  useEffect(() => {
    setEdges({ up: false, down: false })
  }, [selectedId, matchesKey])

  // Set while a step runs, so rapid presses in the same tick are still blocked.
  const running = useRef<AbortController | null>(null)
  const listDirection = navQuery?.direction ?? 'backward'
  // A click on another row, or another stream or filter, wins over a step in flight.
  useEffect(
    () => () => {
      running.current?.abort()
      running.current = null
    },
    [connectionId, streamName, selectedId, matchesKey, navQuery?.subjectFilter, listDirection],
  )

  const step = useCallback(
    async (visual: VisualDirection) => {
      if (!canNavigate || running.current) return
      const matches = navQuery?.sequences
      const matchIndex = matches ? neighbourMatch(matches, sequence!, visual, listDirection) : -1
      const target = matches ? null : resolveNavTarget(visual, listDirection, sequence!)
      if (target === 'edge' || (matches && (matchIndex < 0 || matchIndex >= matches.length))) {
        setEdges((prev) => ({ ...prev, [visual]: true }))
        return
      }
      const controller = new AbortController()
      running.current = controller
      const slow = setTimeout(() => setLoadingDir(visual), SLOW_STEP_MS)
      try {
        const next = matches
          ? await firstStoredMatch(connectionId!, streamName!, matches, matchIndex, visual === 'up' ? -1 : 1, controller.signal)
          : await nextStoredMessage(connectionId!, streamName!, target!, navQuery?.subjectFilter, controller.signal)
        if (controller.signal.aborted) return
        if (!next) {
          setEdges((prev) => ({ ...prev, [visual]: true }))
          return
        }
        onSelectMessage(toSelectedHistoryMessage(next))
      } catch (err) {
        if (!controller.signal.aborted) toast.error(getErrorMessage(err))
      } finally {
        clearTimeout(slow)
        if (running.current === controller) running.current = null
        if (!running.current) setLoadingDir(null)
      }
    },
    [canNavigate, navQuery, listDirection, sequence, streamName, connectionId, onSelectMessage],
  )

  const goPrev = useCallback(() => void step('up'), [step])
  const goNext = useCallback(() => void step('down'), [step])

  useEffect(() => {
    if (!keyboardEnabled || !canNavigate) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      // Editable elements keep their native behaviour; the message grid keeps
      // its own roving-focus arrows; dialogs keep arrows to themselves.
      const target = e.target instanceof HTMLElement ? e.target : null
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="grid"], [role="dialog"]')) {
        return
      }
      e.preventDefault()
      void step(e.key === 'ArrowUp' ? 'up' : 'down')
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [keyboardEnabled, canNavigate, step])

  return {
    goPrev,
    goNext,
    canNavigate,
    prevDisabled: !canNavigate || edges.up,
    nextDisabled: !canNavigate || edges.down,
    prevLoading: loadingDir === 'up',
    nextLoading: loadingDir === 'down',
  }
}
