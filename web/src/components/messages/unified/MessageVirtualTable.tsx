import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { ViewMode } from '@/contexts/settings'
import { useNarrowElement } from '@/hooks/useNarrowElement'
import type { Message } from '@/types/nats'
import { isGap, type FeedGap, type LiveMessage } from '@/contexts/live'
import { useTextScale } from '@/hooks/useTextScale'
import { useToday } from '@/hooks/useToday'
import { formatBytes, formatDateTime, formatDayTimeWithMs, formatTimestamp } from '@/utils/formatters'
import { scrollBehavior } from '@/utils/motion'
import { plural } from '@/utils/plural'
import { getSubjectColor } from '@/utils/subjectColors'
import { CheckIcon, ReplyIcon } from '@/components/ui'
import { useStreamBookmarks, type Bookmark } from '@/contexts/bookmarks'
import { useTick } from '@/hooks/useTick'
import { historyId, isAddressable, sequenceLabel } from '@/shared/domain/sequence'
import { BookmarkButton } from '../../bookmarks/BookmarkButton'
import { useBookmarkToggle, type MarkedMessage } from '../../bookmarks/useBookmarkToggle'
import { decodeMark } from '../decodeLoss'
import { gapText } from './gapText'
import { livePayloadPreview } from './messageListUtils'

type AnyMessage = Message | LiveMessage
type AnyRow = AnyMessage | FeedGap

const STACKED_BELOW_PX = 560
/** Heights in pixels at the usual font size; a stacked row shows two lines. */
const ROW_HEIGHT = { wide: { comfortable: 52, compact: 36 }, stacked: { comfortable: 56, compact: 42 } }
const GAP_HEIGHT = 28
/** Closer to the top than this the live feed counts as scrolled to its newest message. */
const AT_TOP_PX = 50
const RECEIVED_WIDTH = { relative: 'w-28', absolute: 'w-40', iso: 'w-60' }
/** With the day of messages from before midnight in it. */
const RECEIVED_DAY_WIDTH = 'w-44'
/** The room the button that scrolls to the top takes. */
const SCROLL_BUTTON_PX = 56

interface RowProps {
  msg: AnyMessage
  index: number
  mode: ViewMode
  isSelected: boolean
  isNew: boolean
  isCompareHighlighted: boolean
  compareMode: boolean
  rowHeight: number
  stacked: boolean
  compact: boolean
  /** The message can have a bookmark. */
  canBookmark: boolean
  bookmark: Bookmark | undefined
  onToggleBookmark: (message: MarkedMessage, bookmark: Bookmark | undefined) => void
  /** When the message came, as the list tells it. */
  received: string
  receivedWidth: string
  /** Whether somebody waits for a reply to this message. */
  isRequest: boolean
  showSequence: boolean
  showPayload: boolean
  translateY: number
  /**
   * Roving tabindex: exactly one row has tabIndex=0 (Tab enters grid; arrows
   * move within).
   */
  isFocused: boolean
  /** The row Tab enters the grid at. */
  isTabStop: boolean
  canPullFocus: () => boolean
  onActivateIndex: (index: number) => void
  onFocusIndex: (index: number) => void
}

function GapRow({ gap, height, translateY }: { gap: FeedGap; height: number; translateY: number }) {
  const { text, hint } = gapText(gap)
  return (
    <div
      role="row"
      data-testid="feed-gap"
      className="absolute left-0 top-0 flex w-full items-center border-b border-status-warning-border bg-status-warning-bg px-3 text-xs text-status-warning-text"
      style={{ height: `${height}px`, transform: `translateY(${translateY}px)` }}
    >
      <span role="gridcell" className="min-w-0 truncate" title={hint ? `${text}. ${hint}` : text}>
        {text}
      </span>
    </div>
  )
}

function LivePayload({ message, isRequest }: { message: LiveMessage; isRequest: boolean }) {
  const mark = decodeMark(message)
  return (
    <>
      {isRequest && (
        <span
          className="shrink-0 inline-flex items-center gap-1 rounded bg-accent-light px-1 py-0.5 font-sans text-2xs font-medium text-accent-text"
          title="A request: the sender waits for a reply. Open the message to answer it."
        >
          <ReplyIcon className="w-3 h-3" />
          request
        </span>
      )}
      {mark && (
        <span
          data-testid="decode-mark"
          className={`shrink-0 rounded px-1 py-0.5 font-sans text-2xs font-medium ${
            mark.warning ? 'bg-status-warning-bg text-status-warning-text' : 'bg-accent-light text-accent-text'
          }`}
          title={mark.details}
        >
          {mark.label}
        </span>
      )}
      <span className="truncate">{livePayloadPreview(message) || <span className="font-sans text-content-muted">empty</span>}</span>
    </>
  )
}

// React.memo'd so a row only re-renders on its own data/selection change — else
// the whole viewport repaints on every parent state change.
const MessageRow = memo(function MessageRow({
  msg,
  index,
  mode,
  isSelected,
  isNew,
  isCompareHighlighted,
  compareMode,
  rowHeight,
  stacked,
  compact,
  canBookmark,
  bookmark,
  onToggleBookmark,
  received,
  receivedWidth,
  isRequest,
  showSequence,
  showPayload,
  translateY,
  isFocused,
  isTabStop,
  canPullFocus,
  onActivateIndex,
  onFocusIndex,
}: RowProps) {
  const rowRef = useRef<HTMLDivElement | null>(null)
  const cellPadding = compact ? 'px-3 py-1' : 'px-3 py-2'
  const isHistory = mode === 'history'
  const subjectColor = getSubjectColor(msg.subject)
  const noSequence = isHistory || msg.sequence ? undefined : 'A consumer finished this message before natscope could read its number from the stream'
  const showBookmark = canBookmark && !compareMode
  const toggleBookmark = () => onToggleBookmark({ sequence: msg.sequence!, timestamp: msg.timestamp }, bookmark)

  useEffect(() => {
    if (
      isFocused &&
      rowRef.current &&
      document.activeElement !== rowRef.current &&
      canPullFocus()
    ) {
      rowRef.current.focus({ preventScroll: true })
    }
  }, [isFocused, canPullFocus])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onActivateIndex(index)
      return
    }
    // The key by its place: in another layout it gives another letter.
    if (e.code === 'KeyB' && !e.ctrlKey && !e.metaKey && !e.altKey && showBookmark) {
      e.preventDefault()
      if (!e.repeat) toggleBookmark()
    }
  }

  return (
    <div
      ref={rowRef}
      role="row"
      aria-selected={isSelected || isCompareHighlighted}
      tabIndex={isTabStop ? 0 : -1}
      onFocus={() => onFocusIndex(index)}
      onKeyDown={handleKeyDown}
      className={`flex items-center cursor-pointer transition-colors duration-300 motion-reduce:transition-none border-b border-l-4 outline-none focus-visible:ring-2 focus-visible:ring-border-focus focus-visible:ring-inset ${
        isCompareHighlighted
          ? 'bg-indigo-100 border-l-indigo-500'
          : isSelected
            ? 'bg-accent-muted border-l-blue-500'
            : isNew
              ? 'bg-yellow-100/70 border-l-yellow-400'
              : subjectColor
                ? `${subjectColor.bg} ${subjectColor.border} hover:opacity-80`
                : 'bg-surface-primary border-l-transparent hover:bg-surface-secondary'
      }`}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: `${rowHeight}px`,
        transform: `translateY(${translateY}px)`,
      }}
      onClick={() => onActivateIndex(index)}
    >
      {!showPayload && (
        <div className={stacked && !showBookmark && !compareMode ? 'hidden' : 'w-8 shrink-0 flex items-center justify-center'} role="gridcell">
          {compareMode && isHistory ? (
            <div
              className={`w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${
                isCompareHighlighted
                  ? 'bg-indigo-500 border-indigo-500'
                  : 'border-border-strong hover:border-indigo-400'
              }`}
              aria-hidden="true"
            >
              {isCompareHighlighted && (
                <CheckIcon className="w-3 h-3 text-content-inverse" />
              )}
            </div>
          ) : showBookmark ? (
            <BookmarkButton isBookmarked={!!bookmark} onToggle={toggleBookmark} tabIndex={-1} />
          ) : null}
        </div>
      )}
      {stacked ? (
        <div className="flex-1 min-w-0 px-3 leading-tight">
          <div className="flex items-baseline gap-2">
            <div className={`min-w-0 flex-1 truncate text-sm font-mono ${subjectColor?.text || 'text-content-primary'}`} role="gridcell" title={msg.subject}>
              {msg.subject}
            </div>
            <div className="shrink-0 text-xs font-mono text-content-secondary" role="gridcell" title={formatDateTime(msg.timestamp)}>
              {received}
            </div>
          </div>
          <div className={`${compact ? '' : 'mt-1'} flex items-center gap-2 text-xs text-content-secondary`}>
            {showSequence && (
              <div className="shrink-0 font-mono" role="gridcell" title={noSequence}>
                {noSequence ? '—' : `#${sequenceLabel(msg)}`}
              </div>
            )}
            <div className="min-w-0 flex-1 flex items-center gap-1.5 font-mono" role="gridcell">
              {showPayload && <LivePayload message={msg as LiveMessage} isRequest={isRequest} />}
            </div>
            <div className="shrink-0 whitespace-nowrap" role="gridcell">
              {formatBytes(msg.data_size)}
            </div>
          </div>
        </div>
      ) : (
        <>
          {showSequence && (
            <div className={`${cellPadding} text-sm font-mono text-content-primary w-20 shrink-0 truncate`} role="gridcell" title={noSequence ?? msg.exact_sequence}>
              {noSequence ? '—' : sequenceLabel(msg)}
            </div>
          )}
          <div
            className={`${cellPadding} text-sm truncate ${showPayload ? 'flex-[2] min-w-0' : 'flex-1'} ${subjectColor?.text || 'text-content-primary'}`}
            role="gridcell"
            title={msg.subject}
          >
            <span className="font-mono">{msg.subject}</span>
          </div>
          {showPayload && (
            <div className={`${cellPadding} flex-[3] min-w-0 flex items-center gap-1.5 text-xs font-mono text-content-secondary`} role="gridcell">
              <LivePayload message={msg as LiveMessage} isRequest={isRequest} />
            </div>
          )}
          <div className={`${cellPadding} text-sm text-content-secondary ${receivedWidth} shrink-0 font-mono whitespace-nowrap`} role="gridcell" title={formatDateTime(msg.timestamp)}>
            {received}
          </div>
          <div className={`${cellPadding} text-sm text-content-secondary w-24 shrink-0 whitespace-nowrap text-right`} role="gridcell">
            {formatBytes(msg.data_size)}
          </div>
        </>
      )}
    </div>
  )
})

interface Props {
  /** The gaps of a live feed are rows of their own. */
  messages: AnyRow[]
  mode: ViewMode
  selectedMessageId?: string | null
  newMessageIds: ReadonlySet<string>
  compareMode: boolean
  isCompareSelected: (msg: Message) => boolean
  compact: boolean
  streamName: string
  connectionId: string | null
  timestampFormat: 'relative' | 'absolute' | 'iso'
  showSequence?: boolean
  showPayload?: boolean
  /** Whether somebody waits for a reply to a live message. */
  isRequest?: (msg: LiveMessage) => boolean
  /** Keep the newest message in view in the live feed, unless the user scrolled away from the top. */
  autoScroll: boolean
  onSelectHistory: (msg: Message) => void
  onSelectLive: (msg: LiveMessage) => void
  onCompareSelect: (msg: Message) => void
  /** The selection the list has scrolled to. A list that outlives its table keeps it, so that no table scrolls there twice. */
  scrolledFor?: MutableRefObject<string | null>
  /** Reads more rows when the arrow keys go on past the last one. */
  onStepPastEnd?: () => void
}

const NO_REQUEST = () => false

export function MessageVirtualTable({
  messages,
  mode,
  selectedMessageId,
  newMessageIds,
  compareMode,
  isCompareSelected,
  compact,
  streamName,
  connectionId,
  timestampFormat,
  showSequence = true,
  showPayload = false,
  isRequest = NO_REQUEST,
  autoScroll,
  onSelectHistory,
  onSelectLive,
  onCompareSelect,
  scrolledFor,
  onStepPastEnd,
}: Props) {
  const parentRef = useRef<HTMLDivElement>(null!)
  const textScale = useTextScale()
  const stacked = useNarrowElement(parentRef, STACKED_BELOW_PX * textScale)
  const rowHeight = ROW_HEIGHT[stacked ? 'stacked' : 'wide'][compact ? 'compact' : 'comfortable'] * textScale
  const gapHeight = GAP_HEIGHT * textScale
  const prevFirstIdRef = useRef<string | null>(null)
  const atTopRef = useRef(true)
  const [showScrollTop, setShowScrollTop] = useState(false)
  /** Live messages that arrived above the visible rows. */
  const [unseen, setUnseen] = useState(0)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const isHistory = mode === 'history'
  const today = useToday()
  useTick(1_000, isHistory && timestampFormat === 'relative')
  const bookmarks = useStreamBookmarks(isHistory ? connectionId : null, streamName)
  const { toggle: toggleBookmark, confirm: bookmarkConfirm } = useBookmarkToggle(connectionId ?? '', streamName)
  const receivedWidth = isHistory
    ? RECEIVED_WIDTH[timestampFormat]
    : messages.some((m) => !isGap(m) && m.timestamp < today) ? RECEIVED_DAY_WIDTH : RECEIVED_WIDTH.relative

  const idOf = useCallback(
    (row: AnyRow) => (isGap(row) || !isHistory ? (row as LiveMessage | FeedGap).id : historyId(row)),
    [isHistory],
  )
  const heightOf = useCallback((row: AnyRow) => (isGap(row) ? gapHeight : rowHeight), [rowHeight, gapHeight])

  useEffect(() => {
    const el = parentRef.current
    if (!el) return
    const handler = () => {
      setShowScrollTop(el.scrollTop > 200)
      atTopRef.current = el.scrollTop < AT_TOP_PX
      if (el.scrollTop === 0) setUnseen(0)
    }
    el.addEventListener('scroll', handler)
    return () => el.removeEventListener('scroll', handler)
  }, [])

  useLayoutEffect(() => {
    const firstId = messages.length > 0 ? idOf(messages[0]) : null
    const prevFirstId = prevFirstIdRef.current
    prevFirstIdRef.current = firstId
    const el = parentRef.current
    if (firstId === null) setUnseen(0)
    if (firstId === null || firstId === prevFirstId || !el) return
    if ((isHistory || autoScroll) && atTopRef.current) {
      el.scrollTop = 0
      return
    }
    const inserted = messages.findIndex((m) => idOf(m) === prevFirstId)
    if (inserted <= 0) return
    const above = messages.slice(0, inserted)
    el.scrollTop += above.reduce((sum, row) => sum + heightOf(row), 0)
    if (el.scrollTop > 0) setUnseen((count) => count + above.filter((row) => !isGap(row)).length)
  }, [messages, isHistory, autoScroll, idOf, heightOf])

  // A new function for new rows makes the virtualizer lay them out again: gaps are lower than messages.
  const keyOf = useCallback((index: number) => idOf(messages[index]), [messages, idOf])
  const rowVirtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => heightOf(messages[index]),
    getItemKey: keyOf,
    overscan: 10,
    // Lets the last row out from under the button.
    paddingEnd: showScrollTop ? SCROLL_BUTTON_PX : 0,
  })

  useLayoutEffect(() => {
    rowVirtualizer.measure()
  }, [rowVirtualizer, rowHeight])

  const ownScrolledFor = useRef<string | null>(null)
  const scrolledForIdRef = scrolledFor ?? ownScrolledFor
  useEffect(() => {
    if (!selectedMessageId || scrolledForIdRef.current === selectedMessageId) return
    const index = messages.findIndex((m) => idOf(m) === selectedMessageId)
    if (index < 0) return // selection is past the loaded page — nothing to scroll to
    scrolledForIdRef.current = selectedMessageId
    rowVirtualizer.scrollToIndex(index, { align: 'auto' })
  }, [selectedMessageId, messages, idOf, rowVirtualizer, scrolledForIdRef])

  const scrollToTop = () => {
    if (isHistory) {
      parentRef.current?.scrollTo({ top: 0, behavior: scrollBehavior() })
      return
    }
    // A smooth scroll never arrives: every message that comes meanwhile moves the rows and breaks it off.
    atTopRef.current = true
    setUnseen(0)
    if (parentRef.current) parentRef.current.scrollTop = 0
  }

  const activate = useCallback(
    (msg: AnyMessage) => {
      if (compareMode && isHistory) {
        onCompareSelect(msg as Message)
      } else if (isHistory) {
        onSelectHistory(msg as Message)
      } else {
        onSelectLive(msg as LiveMessage)
      }
    },
    [compareMode, isHistory, onCompareSelect, onSelectHistory, onSelectLive],
  )

  const messagesRef = useRef(messages)
  useEffect(() => {
    messagesRef.current = messages
  }, [messages])

  const canPullFocus = useCallback(
    () => parentRef.current?.contains(document.activeElement) ?? false,
    [],
  )

  const handleFocusIndex = useCallback(
    (index: number) => {
      const msg = messagesRef.current[index]
      if (msg) setFocusedId(idOf(msg))
    },
    [idOf],
  )

  const handleActivateIndex = useCallback(
    (index: number) => {
      const msg = messagesRef.current[index]
      if (!msg || isGap(msg)) return
      setFocusedId(idOf(msg))
      activate(msg)
    },
    [idOf, activate],
  )

  const focusedIndexRaw = focusedId ? messages.findIndex((m) => idOf(m) === focusedId) : -1
  const safeFocusedIndex = focusedIndexRaw >= 0 ? focusedIndexRaw : 0

  // The active row can be scrolled out of the rendered ones; Tab then enters the grid at the first row in view.
  const rows = rowVirtualizer.getVirtualItems()
  const firstInView = rows.find((row) => row.start >= (rowVirtualizer.scrollOffset ?? 0)) ?? rows[0]
  const tabStop = rows.some((row) => row.index === safeFocusedIndex) ? safeFocusedIndex : firstInView?.index

  /** The row to step to once it is loaded. */
  const awaited = useRef<number | null>(null)
  const moveFocus = useCallback(
    (next: number) => {
      const list = messagesRef.current
      if (list.length === 0) return
      awaited.current = null
      if (next >= list.length && onStepPastEnd) {
        awaited.current = list.length
        onStepPastEnd()
      }
      let clamped = Math.max(0, Math.min(list.length - 1, next))
      const step = next < safeFocusedIndex ? -1 : 1
      while (list[clamped] && isGap(list[clamped])) clamped += step
      if (!list[clamped]) return
      setFocusedId(idOf(list[clamped]))
      // The scroll may take the focused row out of the document, and the focus with it. The list holds the focus until the
      // new row is there and takes it.
      if (clamped !== safeFocusedIndex) parentRef.current?.focus({ preventScroll: true })
      rowVirtualizer.scrollToIndex(clamped, { align: 'auto' })
      // The details follow the arrows once they are open.
      const row = list[clamped]
      if (selectedMessageId && !compareMode && !isGap(row) && idOf(row) !== selectedMessageId) activate(row)
    },
    [idOf, rowVirtualizer, safeFocusedIndex, onStepPastEnd, selectedMessageId, compareMode, activate],
  )
  useEffect(() => {
    if (awaited.current !== null && messages.length > awaited.current) moveFocus(awaited.current)
  }, [messages, moveFocus])

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        moveFocus(safeFocusedIndex + 1)
        break
      case 'ArrowUp':
        e.preventDefault()
        moveFocus(safeFocusedIndex - 1)
        break
      case 'PageDown':
        e.preventDefault()
        moveFocus(safeFocusedIndex + 10)
        break
      case 'PageUp':
        e.preventDefault()
        moveFocus(safeFocusedIndex - 10)
        break
      case 'Home':
        e.preventDefault()
        moveFocus(0)
        break
      case 'End':
        e.preventDefault()
        moveFocus(messages.length - 1)
        break
    }
  }

  return (
    <>
    <div
      className="relative flex-1 min-h-0 flex flex-col"
      role="grid"
      aria-label={streamName ? `Messages in ${streamName}` : 'Received messages'}
      aria-rowcount={messages.length}
      onKeyDown={handleGridKeyDown}
    >
      {!stacked && (
        <div className="bg-surface-secondary flex border-b text-xs font-medium text-content-secondary uppercase" role="row">
          {!showPayload && <div className="w-8 shrink-0" role="columnheader" aria-label="Bookmark" />}
          {showSequence && <div className="px-3 py-2 w-20 shrink-0" role="columnheader">Seq</div>}
          <div className={`px-3 py-2 ${showPayload ? 'flex-[2] min-w-0' : 'flex-1'}`} role="columnheader">Subject</div>
          {showPayload && <div className="px-3 py-2 flex-[3] min-w-0" role="columnheader">Payload</div>}
          <div className={`px-3 py-2 ${receivedWidth} shrink-0`} role="columnheader">Received</div>
          <div className="px-3 py-2 w-24 shrink-0 text-right" role="columnheader">Size</div>
        </div>
      )}

      <div
        ref={parentRef}
        tabIndex={-1}
        className="flex-1 min-h-0 overflow-auto relative focus:outline-none"
        role="rowgroup"
        data-testid="message-rows"
      >
        <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
          {rows.map((virtualItem) => {
            const msg = messages[virtualItem.index]
            if (!msg) return null
            const id = idOf(msg)
            if (isGap(msg)) return <GapRow key={id} gap={msg} height={virtualItem.size} translateY={virtualItem.start} />
            const isSelected = selectedMessageId === id
            const isNew = !isHistory && newMessageIds.has((msg as LiveMessage).id)
            const isCompareHighlighted = compareMode && isHistory && isCompareSelected(msg as Message)
            const isFocused = virtualItem.index === safeFocusedIndex
            const isTabStop = virtualItem.index === tabStop

            return (
              <MessageRow
                key={id}
                msg={msg}
                index={virtualItem.index}
                mode={mode}
                isSelected={isSelected}
                isNew={isNew}
                isCompareHighlighted={isCompareHighlighted}
                compareMode={compareMode}
                rowHeight={virtualItem.size}
                stacked={stacked}
                compact={compact}
                canBookmark={isHistory && !!connectionId && !!msg.sequence && isAddressable(msg.sequence)}
                bookmark={isHistory ? bookmarks.of(msg) : undefined}
                onToggleBookmark={toggleBookmark}
                received={isHistory ? formatTimestamp(msg.timestamp, timestampFormat) : formatDayTimeWithMs(msg.timestamp, today)}
                receivedWidth={receivedWidth}
                isRequest={!isHistory && isRequest(msg as LiveMessage)}
                showSequence={showSequence}
                showPayload={showPayload}
                translateY={virtualItem.start}
                isFocused={isFocused}
                isTabStop={isTabStop}
                canPullFocus={canPullFocus}
                onActivateIndex={handleActivateIndex}
                onFocusIndex={handleFocusIndex}
              />
            )
          })}
        </div>
      </div>

      {unseen > 0 && (
        <button
          type="button"
          onClick={scrollToTop}
          data-testid="feed-unseen"
          className="absolute top-10 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full border border-blue-200 bg-accent-light text-accent-text text-xs font-medium shadow-lg hover:bg-accent-muted z-10"
        >
          ↑ {plural(unseen, 'new message')}
        </button>
      )}
      {showScrollTop && (
        <button
          onClick={scrollToTop}
          className="absolute bottom-4 right-4 p-2 bg-surface-primary border border-border-strong rounded-full shadow-lg hover:bg-surface-secondary transition-colors z-10"
          title="Scroll to top"
          aria-label="Scroll to top"
        >
          <svg className="w-5 h-5 text-content-secondary" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 10l7-7m0 0l7 7m-7-7v18" />
          </svg>
        </button>
      )}
    </div>
    {bookmarkConfirm}
    </>
  )
}
