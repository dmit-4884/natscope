import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useMessages } from '@/contexts/messages'
import type { StreamScope } from '@/stores/drafts/draftStore'
import { setNavQuery, useMessagesView } from '@/stores/drafts/messagesView'
import { useStreamDetail, streamKeys } from '@/contexts/streams'
import { isGap, streamFeed, useLiveFeed, type LiveMessage } from '@/contexts/live'
import type { Message } from '@/types/nats'
import { historyId, sequenceLabel } from '@/shared/domain/sequence'
import type { DeletedMessage, FilterValues, SelectedMessage } from '@/types/messages'
import { useStreamBookmarks } from '@/contexts/bookmarks'
import { useConnectionPaths } from '@/contexts/connection'
import { getErrorMessage, getErrorReason } from '@/api/errors'
import { formatDateTime } from '@/utils/formatters'
import { Alert, StaleNotice } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { RefreshIcon } from '@/components/ui'
import {
  useDisplayPreferences,
  useMessagesPolicy,
  type ViewMode,
} from '@/contexts/settings'
import { parseLocalTime } from '@/utils/localTime'
import { plural } from '@/utils/plural'
import MessageDiffViewer from './MessageDiffViewer'
import ExportDialog from './ExportDialog'
import StreamStatsHeader from './StreamStatsHeader'
import { EMPTY_FILTERS, filterErrors, headerCondition, toSearchQuery } from './searchQuery'
import { MessageToolbar } from './unified/MessageToolbar'
import { CompareModeBar } from './unified/CompareModeBar'
import {
  NoStreamSelected,
  MessagesLoading,
  EmptyFeedState,
  EmptyMessagesState,
  UnnumberedNotice,
  WorkQueueWarning,
} from './unified/MessageListStates'
import { FeedSummary } from './unified/FeedSummary'
import { LiveLinkNotice } from './unified/LiveLinkNotice'
import { MessageVirtualTable } from './unified/MessageVirtualTable'
import { useDisplayRate } from './unified/useDisplayRate'
import { useMessageSearch, type MessageSearch } from './unified/useMessageSearch'
import { SearchStatusBar } from './unified/SearchStatusBar'
import { toSelectedHistoryMessage, toSelectedLiveMessage } from './unified/selectedMessage'
import { liveToMessage, isExportableMessage } from './unified/messageListUtils'

interface UnifiedMessageListProps {
  streamName: string | null
  connectionId: string | null
  onSelectMessage: (message: SelectedMessage | null) => void
  selectedMessage?: SelectedMessage | null
  /** The message deleted last; a new object for every deletion. */
  deletedMessage?: DeletedMessage | null
  scope: StreamScope
}

function searchEmptyText(search: MessageSearch): string {
  switch (search.status) {
    case 'running':
    case 'idle':
      return 'Looking for matching messages…'
    case 'error':
      return 'No results: the search failed.'
    default:
      return search.canContinue ? 'No message matched in the part searched so far.' : 'No message matched.'
  }
}

export default function UnifiedMessageList({
  streamName,
  connectionId,
  onSelectMessage,
  selectedMessage = null,
  deletedMessage,
  scope,
}: UnifiedMessageListProps) {
  const queryClient = useQueryClient()
  const display = useDisplayPreferences()
  const msgSettings = useMessagesPolicy()
  const paths = useConnectionPaths()
  const bookmarks = useStreamBookmarks(connectionId, streamName)

  const [view, setView] = useMessagesView(scope)
  const mode: ViewMode = view.mode ?? (display.defaultViewMode === 'realtime' ? 'realtime' : 'history')
  const limit = view.limit ?? (msgSettings.defaultPageSize || 50)
  const filters = view.filters ?? EMPTY_FILTERS
  const setMode = useCallback((next: ViewMode) => setView({ mode: next }), [setView])
  const setLimit = useCallback((next: number) => setView({ limit: next }), [setView])
  const displayRate = useDisplayRate(mode === 'realtime', view.displayRate)
  const setFilters = useCallback((next: FilterValues) => setView({ filters: next }), [setView])
  const [showFiltersPanel, setShowFiltersPanel] = useState(false)

  const [showExportDialog, setShowExportDialog] = useState(false)
  const [compareMode, setCompareMode] = useState(false)
  const [compareMessages, setCompareMessages] = useState<[Message | null, Message | null]>([null, null])
  const [showDiffViewer, setShowDiffViewer] = useState(false)


  // Jump-to-time: a startDate switches paging from sequence to a time anchor
  // (mutually exclusive server-side; reads forward).
  const jumpStartMs = parseLocalTime(filters.startDate)
  const jumpActive = jumpStartMs != null

  const listDirection = msgSettings.defaultDirection as 'backward' | 'forward'
  const effectiveDirection = jumpActive ? ('forward' as const) : listDirection
  /** Why the filters find nothing: they were fine when applied, and the order or the start changed since. */
  const filterProblem = mode === 'history' ? Object.values(filterErrors(filters, listDirection))[0] : undefined

  const searchQuery = useMemo(
    () => (mode === 'history' && !filterProblem ? toSearchQuery(filters, listDirection) : null),
    [mode, filters, listDirection, filterProblem],
  )
  const searchActive = searchQuery != null
  const search = useMessageSearch(connectionId, streamName, searchQuery)
  const searchSequences = useMemo(() => search.messages.map((m) => m.sequence), [search.messages])

  // Publish the effective query context for arrow navigation (StreamView) —
  // it must fetch with exactly the filters/direction the list shows.
  useEffect(() => {
    setNavQuery(scope, {
      subjectFilter: filters.subject || undefined,
      sequences: searchQuery ? searchSequences : undefined,
      direction: searchQuery?.direction ?? effectiveDirection,
    })
  }, [scope, filters.subject, effectiveDirection, searchQuery, searchSequences])

  const history = useMessages(
    connectionId,
    streamName,
    {
      limit,
      subject_filter: filters.subject || undefined,
      start_seq: jumpActive ? undefined : (filters.startSequence ?? undefined),
      start_time: jumpActive ? jumpStartMs : undefined,
      direction: effectiveDirection,
    },
    mode === 'history' && !searchActive && !filterProblem,
  )
  const { messages: historyMessages, error, hasNextPage, isFetchingNextPage, fetchNextPage } = history
  const isFetching = history.isFetching && !isFetchingNextPage
  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  const { remove: removeFound } = search
  useEffect(() => {
    if (deletedMessage?.connectionId !== connectionId || deletedMessage?.streamName !== streamName) return
    const { sequence } = deletedMessage
    removeFound(sequence)
    streamFeed(connectionId ?? '', streamName ?? '').remove(sequence)
    setCompareMessages(([a, b]) => {
      const [first = null, second = null] = [a, b].filter((m) => m && m.sequence !== sequence)
      return [first, second]
    })
  }, [deletedMessage, connectionId, streamName, removeFound])

  const { data: streamDetail } = useStreamDetail(streamName, connectionId)
  const availableSubjects = useMemo(
    () => (streamDetail?.subjects ? [...streamDetail.subjects].sort() : []),
    [streamDetail?.subjects],
  )

  // A stream made anew under the name has other messages, so nothing that was read before stands.
  const createdAt = streamDetail?.created
  const [knownStream, setKnownStream] = useState(createdAt)
  const { restart: restartSearch } = search
  useEffect(() => {
    if (createdAt === undefined || createdAt === knownStream) return
    setKnownStream(createdAt)
    if (knownStream === undefined || !connectionId || !streamName) return
    setCompareMessages([null, null])
    setShowDiffViewer(false)
    if (searchActive) restartSearch()
    void queryClient.invalidateQueries({ queryKey: streamKeys.messages(connectionId, streamName) })
  }, [createdAt, knownStream, connectionId, streamName, searchActive, restartSearch, queryClient])

  const retention = streamDetail?.config?.retention?.toLowerCase()

  const feed = useMemo(() => streamFeed(connectionId ?? '', streamName ?? ''), [connectionId, streamName])
  const live = useLiveFeed({
    feed,
    connectionId,
    source: useMemo(() => {
      if (!streamName) return null
      const header = headerCondition(filters.header)
      return {
        stream: streamName,
        subjectFilter: filters.subject.trim() || undefined,
        conditions: {
          text: filters.contentRegex ? filters.contentFilter : filters.contentFilter.trim(),
          regex: filters.contentRegex,
          headerName: header?.name,
          headerValue: header?.value,
        },
      }
    }, [streamName, filters.subject, filters.header, filters.contentFilter, filters.contentRegex]),
    enabled: mode === 'realtime',
    maxDisplayRate: displayRate.rate,
  })
  const liveMessages = useMemo(() => live.rows.filter((row): row is LiveMessage => !isGap(row)), [live.rows])
  const liveFiltered = !!filters.subject.trim() || !!filters.contentFilter.trim() || !!headerCondition(filters.header)
  const unnumbered = useMemo(() => liveMessages.some((m) => !m.sequence), [liveMessages])

  const historyLoading = mode === 'history' && !searchActive && !filterProblem && history.isPending
  const shownHistory = searchActive ? search.messages : historyMessages
  const listRows = mode === 'history' ? shownHistory : live.rows
  const messageCount = mode === 'history' ? shownHistory.length : liveMessages.length

  const exportMessages: Message[] = useMemo(
    () =>
      (mode === 'history' ? shownHistory : liveMessages.map(liveToMessage)).filter(
        isExportableMessage,
      ),
    [mode, shownHistory, liveMessages],
  )

  const handleFilterChange = (key: keyof FilterValues) => {
    setFilters({
      ...filters,
      [key]: EMPTY_FILTERS[key],
      ...(key === 'contentFilter' ? { contentRegex: false } : {}),
    })
  }

  const handleClearAllFilters = () => setFilters(EMPTY_FILTERS)

  const handleClearLive = () => {
    feed.clear()
    onSelectMessage(null)
  }

  // useCallback for stable identities — otherwise React.memo on rows falls
  // through and they re-render on every filter keystroke.
  const isCompareSelected = useCallback(
    (msg: Message) =>
      compareMessages.some((picked) => picked && historyId(picked) === historyId(msg)),
    [compareMessages],
  )

  const handleCompareSelect = useCallback((msg: Message) => {
    const [first, second] = compareMessages
    const isPicked = (picked: Message | null) => !!picked && historyId(picked) === historyId(msg)
    if (isPicked(first)) setCompareMessages([second, null])
    else if (isPicked(second) || !first) setCompareMessages([isPicked(second) ? first : msg, null])
    else setCompareMessages([first, msg])
  }, [compareMessages])

  const handleSelectHistoryMessage = useCallback((msg: Message) => {
    onSelectMessage(toSelectedHistoryMessage(msg))
  }, [onSelectMessage])

  const handleSelectLiveMessage = useCallback((msg: LiveMessage) => {
    onSelectMessage(toSelectedLiveMessage(msg))
  }, [onSelectMessage])

  const handleToggleCompare = () => {
    setCompareMode((prev) => {
      if (prev) {
        setCompareMessages([null, null])
        setShowDiffViewer(false)
      }
      return !prev
    })
  }

  const handleRefetch = () => {
    if (searchActive) search.restart()
    if (!connectionId || !streamName) return
    // The open message too: it may be gone, or decoded by a new schema.
    void queryClient.invalidateQueries({ queryKey: streamKeys.messages(connectionId, streamName) })
    void queryClient.invalidateQueries({ queryKey: streamKeys.detail(connectionId, streamName) })
  }

  // Stepping past the last row brings the next page, so that the selection stays in the list.
  const selectedMessageId = selectedMessage?.id ?? null
  const selectedRow = selectedMessage ? historyMessages.findIndex((m) => historyId(m) === selectedMessage.id) : -1
  const wasInList = useRef(false)
  useEffect(() => {
    if (selectedMessageId && selectedRow < 0 && wasInList.current && !searchActive && mode === 'history') loadMore()
    wasInList.current = selectedRow >= 0
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new selection is a step
  }, [selectedMessageId])

  // A list for other filters starts at its first message, wherever the open one is.
  const scrolledFor = useRef<string | null>(null)
  const listKey = JSON.stringify([filters, effectiveDirection])
  const shownListKey = useRef(listKey)
  if (shownListKey.current !== listKey) {
    shownListKey.current = listKey
    scrolledFor.current = selectedMessageId
  }

  if (!streamName || !connectionId) {
    return <NoStreamSelected />
  }

  const isWorkQueue = retention === 'workqueue' && mode === 'history'
  // The backend refuses on purpose (would drain the queue); WorkQueueWarning
  // below already explains it and offers the fix, so the red alert is noise.
  const isWorkQueueConsumerError = isWorkQueue && getErrorReason(error) === 'NATS_WORKQUEUE_CONSUMER_NOT_ALLOWED'
  const historyFailed = mode === 'history' && !searchActive && !filterProblem && !!error && !isWorkQueueConsumerError
  const liveDenied = live.rows.length === 0 && live.link.status === 'stopped' && !!live.link.access
  const canLoadMore = mode === 'history' && !searchActive && !filterProblem && hasNextPage
  const loadMoreButton = (
    <button
      data-repeatable
      onClick={loadMore}
      disabled={isFetchingNextPage}
      data-testid="load-more"
      className="px-3 py-1 text-xs font-medium border border-border-strong text-gray-700 rounded-md hover:bg-surface-tertiary disabled:opacity-50 disabled:cursor-not-allowed transition-colors inline-flex items-center gap-1.5"
    >
      {isFetchingNextPage && <RefreshIcon className="w-3 h-3 animate-spin" />}
      {isFetchingNextPage ? 'Loading…' : 'Load more'}
    </button>
  )

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <StreamStatsHeader streamName={streamName} connectionId={connectionId} live={mode === 'realtime' && live.link.status === 'live'} speed={live.speed} />

      <MessageToolbar
        mode={mode}
        onModeChange={setMode}
        filters={filters}
        onFiltersChange={setFilters}
        onRemoveFilter={handleFilterChange}
        onClearAllFilters={handleClearAllFilters}
        showFiltersPanel={showFiltersPanel}
        onToggleFiltersPanel={() => setShowFiltersPanel((v) => !v)}
        availableSubjects={availableSubjects}
        messageCount={historyFailed && !history.isLoaded ? undefined : messageCount}
        limit={limit}
        onLimitChange={setLimit}
        onRefetch={handleRefetch}
        isFetching={isFetching}
        liveLimit={live.limit}
        onLiveLimitChange={(limit) => feed.setLimit(limit)}
        isLive={live.link.status === 'live' && !live.link.natsDown}
        isPaused={live.paused}
        waiting={live.waiting}
        onTogglePause={() => (live.paused ? feed.resume() : feed.pause())}
        onClearLive={handleClearLive}
        displayRate={displayRate.rate}
        preferredRate={displayRate.preferred}
        onDisplayRateChange={(rate) => setView({ displayRate: rate })}
        compareMode={compareMode}
        onToggleCompareMode={handleToggleCompare}
        onOpenExport={() => setShowExportDialog(true)}
        bookmarkCount={bookmarks.count}
        bookmarksHref={paths.bookmarks(streamName)}
        listDirection={listDirection}
      />

      {compareMode && mode === 'history' && (
        <CompareModeBar
          messageA={compareMessages[0]}
          messageB={compareMessages[1]}
          onOpenDiff={() => setShowDiffViewer(true)}
          onCancel={() => {
            setCompareMode(false)
            setCompareMessages([null, null])
          }}
        />
      )}

      {filterProblem && (
        <Alert variant="warning" title="These filters find nothing" className="mx-4 my-2" data-testid="filter-problem">
          {filterProblem} Change them in Filters.
        </Alert>
      )}
      {historyFailed && !history.isLoaded && <ErrorAlert className="mx-4 my-2" message={getErrorMessage(error)} onRetry={() => void history.refetch()} />}
      {historyFailed && history.isLoaded && <StaleNotice error={error} className="mx-4 my-2" />}
      {mode === 'realtime' && !liveDenied && <LiveLinkNotice link={live.link} onConnect={live.connect} />}

      {isWorkQueue && <WorkQueueWarning onSwitchToRealtime={() => setMode('realtime')} />}

      {mode === 'realtime' && unnumbered && <UnnumberedNotice />}

      {historyLoading && <MessagesLoading />}

      {searchActive && searchQuery && <SearchStatusBar search={search} direction={searchQuery.direction} />}

      {mode === 'history' && jumpActive && !searchActive && !filterProblem && !historyLoading && (
        <div
          data-testid="jump-resolved"
          className="px-4 py-2 bg-accent-light border-b border-blue-100 text-xs text-blue-800 flex items-center gap-1.5"
        >
          <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {shownHistory.length > 0 ? (
            <span>
              Jumped to {formatDateTime(jumpStartMs!)} → first message{' '}
              <span className="font-mono font-semibold" data-testid="jump-resolved-seq">
                #{sequenceLabel(shownHistory[0])}
              </span>
            </span>
          ) : (
            <span>No messages at or after {formatDateTime(jumpStartMs!)}</span>
          )}
        </div>
      )}

      {mode === 'realtime' && live.counts.received > 0 && (
        <div className="px-4 py-1 text-xs text-content-tertiary border-b">
          <FeedSummary feed={live} />
        </div>
      )}

      {!historyLoading &&
        (listRows.length === 0 ? (
          mode === 'realtime' ? (
            <EmptyFeedState feed={live} filtered={liveFiltered} onConnect={live.connect} />
          ) : historyFailed || filterProblem ? null : searchActive ? (
            <div className="flex-1 flex items-center justify-center p-6 text-sm text-content-tertiary" data-testid="search-empty">
              {searchEmptyText(search)}
            </div>
          ) : canLoadMore ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-sm text-content-tertiary">
              <span>Nothing on this page yet; {effectiveDirection === 'forward' ? 'newer' : 'older'} messages remain.</span>
              {loadMoreButton}
            </div>
          ) : (
            <EmptyMessagesState subjectFilter={filters.subject} />
          )
        ) : (
          <>
            <MessageVirtualTable
              messages={listRows}
              mode={mode}
              // A row with the number of the open message may be another message, in a stream made anew.
              selectedMessageId={selectedRow >= 0 && historyMessages[selectedRow].timestamp !== selectedMessage?.timestamp ? null : selectedMessageId}
              newMessageIds={live.fresh}
              compareMode={compareMode && mode === 'history'}
              isCompareSelected={isCompareSelected}
              compact={display.density === 'compact'}
              streamName={streamName}
              connectionId={connectionId}
              timestampFormat={display.timestampFormat as 'relative' | 'absolute' | 'iso'}
              autoScroll={display.autoScrollLive}
              onSelectHistory={handleSelectHistoryMessage}
              onSelectLive={handleSelectLiveMessage}
              onCompareSelect={handleCompareSelect}
              scrolledFor={scrolledFor}
              onStepPastEnd={canLoadMore ? loadMore : undefined}
            />
            {canLoadMore && (
              <div className="p-2 bg-surface-secondary border-t flex items-center justify-center gap-3 text-sm text-content-secondary">
                <span>Showing {plural(shownHistory.length, 'message')}.</span>
                {loadMoreButton}
              </div>
            )}
          </>
        ))}

      {showExportDialog && (
        <ExportDialog
          isOpen={showExportDialog}
          onClose={() => setShowExportDialog(false)}
          messages={exportMessages}
          streamName={streamName || ''}
          connectionId={connectionId}
          streamFirstSeq={streamDetail?.state?.first_seq}
          filters={filters}
          listDirection={listDirection}
          totalCount={streamDetail?.state?.messages}
        />
      )}

      {showDiffViewer && (
        <MessageDiffViewer
          messageA={compareMessages[0]}
          messageB={compareMessages[1]}
          connectionId={connectionId}
          streamName={streamName}
          onClose={() => setShowDiffViewer(false)}
        />
      )}
    </div>
  )
}
