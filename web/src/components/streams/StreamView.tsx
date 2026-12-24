import { useCallback, useEffect, useMemo, useState } from 'react'
import { Outlet, useParams, useOutletContext, useSearchParams, useLocation, useNavigate } from 'react-router-dom'
import { Code } from '@connectrpc/connect'
import { useQueryClient } from '@tanstack/react-query'
import { getErrorMessage, isErrorCode } from '@/api/errors'
import { useConnectionPaths } from '@/contexts/connection'
import { streamKeys, useConsumers, useStreamDetail, useStreamRelations } from '@/contexts/streams'
import type { StreamScope } from '@/stores/drafts/draftStore'
import { useMessagesView } from '@/stores/drafts/messagesView'
import type { HeaderDraft } from '@/stores/drafts/messageParts'
import { hasPublishDraft, loadPublishDraft } from '@/stores/drafts/publishDraft'
import { streamNameOf } from '@/utils/paths'
import { toast } from '@/utils/toast'
import { useCompactLayout } from '@/hooks/useMediaQuery'
import { useResizablePanel } from '@/hooks/useResizablePanel'
import { Tabs } from '@/components/ui'
import type { DeletedMessage, SelectedMessage } from '@/types/messages'
import { useMessageNavigation } from '../messages/unified/useMessageNavigation'
import UnifiedMessageViewer from '../messages/UnifiedMessageViewer'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { DetailsPane } from '../common/DetailsPane'
import { ResizeHandle } from '../common/ResizeHandle'
import PublishHistory from './PublishHistory'
import StreamNotFoundState from './StreamNotFoundState'
import StreamTabs from './StreamTabs'
import { isStreamNotFound } from './streamErrors'
import { streamWarnings } from './streamWarnings'
import { useLinkedMessage } from './useLinkedMessage'
import type { StreamPublishFeatures } from './publish/publishOptions'

export interface StreamViewOutletContext {
  /** What the drafts and the view of this stream belong to. */
  scope: StreamScope
  connectionId: string
  connectionName?: string
  streamName: string
  /** The stream is not there; only the Publish tab with a draft still opens. `deleted` once this page has seen it. */
  streamGone: 'deleted' | 'missing' | null
  selectedMessage: SelectedMessage | null
  setSelectedMessage: (msg: SelectedMessage | null) => void
  /** The message deleted last on this page. */
  deletedMessage: DeletedMessage | null
  handleOpenMappings: (subjectPattern?: string) => void
  /** Undefined until the stream loads. */
  subjects?: string[]
  /** Stream's max_msg_size limit in bytes (0/undefined = unlimited). */
  streamMaxMsgSize?: number
  /** Stream flags that gate JetStream publish options; undefined until the stream loads. */
  streamPublishFeatures?: StreamPublishFeatures
}

export default function StreamView() {
  const streamName = streamNameOf(useParams())
  const { connectionId, currentConnection, handleOpenMappings } = useOutletContext<ConnectionOutletContext>()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const paths = useConnectionPaths()
  const scope: StreamScope = useMemo(() => ({ connectionId, streamName: streamName ?? '' }), [connectionId, streamName])

  const [messagesView, setMessagesView] = useMessagesView(scope)
  const selectedMessage = messagesView.selectedMessage

  const { rightPanelPct, containerRef, separatorProps } = useResizablePanel()
  const compact = useCompactLayout()
  const [publishPane, setPublishPane] = useState<'compose' | 'history'>('compose')

  const { data: streamDetail, error: streamError } = useStreamDetail(streamName ?? null, connectionId)
  useStreamRelations(connectionId)
  useConsumers(connectionId ?? undefined, streamName)

  // Select a message: sync to URL (shareable) + persist for survival across
  // navigation.
  const handleSelectMessage = useCallback((msg: SelectedMessage | null) => {
    setMessagesView({ selectedMessage: msg })
    setSearchParams((prev) => {
      const newParams = new URLSearchParams(prev)
      if (msg) {
        newParams.set('msg', msg.id)
      } else {
        newParams.delete('msg')
      }
      return newParams
    }, { replace: true })
  }, [setSearchParams, setMessagesView])

  const [deletedMessage, setDeletedMessage] = useState<DeletedMessage | null>(null)
  const handleDeleted = (message: DeletedMessage) => {
    setDeletedMessage(message)
    handleSelectMessage(null)
  }

  const openLinkedMessage = useCallback(
    (msg: SelectedMessage) => setMessagesView({ selectedMessage: msg }),
    [setMessagesView],
  )
  const dropLinkedMessage = useCallback(
    (sequence: number, error: unknown) => {
      toast.error(isErrorCode(error, Code.NotFound) ? `Message #${sequence} is no longer in the stream` : getErrorMessage(error))
      handleSelectMessage(null)
    },
    [handleSelectMessage],
  )
  useLinkedMessage({
    connectionId: connectionId || null,
    streamName: streamName ?? null,
    param: searchParams.get('msg'),
    selected: selectedMessage,
    onFound: openLinkedMessage,
    onMissing: dropLinkedMessage,
  })

  // Edit & resend: fill the publish draft from a message, then jump to the
  // Publish tab.
  const handleResend = useCallback(
    (draft: { pattern: string; wildcards: string[]; messageJson: string; headers: HeaderDraft[] }) => {
      loadPublishDraft(scope, draft.pattern, { wildcards: draft.wildcards, messageJson: draft.messageJson, headers: draft.headers })
      navigate(paths.stream(scope.streamName, 'publish'))
    },
    [scope, paths, navigate],
  )

  // Determine current tab from URL
  const location = useLocation()
  const isPublishTab = location.pathname.endsWith('/publish')
  const isConfigTab = location.pathname.endsWith('/config')
  const isConsumersTab = location.pathname.endsWith('/consumers')
  const isRelationsTab = location.pathname.endsWith('/relations')

  // Config, Consumers and Relations tabs use full width (no right panel)
  const isFullWidthTab = isConfigTab || isConsumersTab || isRelationsTab

  const streamMissing = isStreamNotFound(streamError)
  const streamDeleted = streamMissing && !!streamDetail
  const queryClient = useQueryClient()
  useEffect(() => {
    // The lists still offer the stream.
    if (streamMissing) queryClient.invalidateQueries({ queryKey: streamKeys.list(connectionId) })
  }, [streamMissing, queryClient, connectionId])

  // Arrow navigation — must be called before the early return (hooks rule).
  const isMessagesTab = !isPublishTab && !isFullWidthTab
  const navigation = useMessageNavigation({
    streamName: streamName ?? null,
    connectionId: connectionId ?? null,
    selectedMessage,
    navQuery: messagesView.navQuery,
    onSelectMessage: handleSelectMessage,
    keyboardEnabled: isMessagesTab && !!selectedMessage,
  })

  if (!connectionId || !streamName) {
    return null
  }

  const unsentMessage = streamMissing && hasPublishDraft(scope)
  if (streamMissing && !(isPublishTab && unsentMessage)) {
    return (
      <div className="flex-1 flex items-center justify-center bg-surface-primary">
        <h1 className="sr-only">Stream: {streamName}</h1>
        <StreamNotFoundState streamName={streamName} deleted={streamDeleted} unsentMessage={unsentMessage} />
      </div>
    )
  }

  const showPublishHistoryOnly = compact && isPublishTab && publishPane === 'history'
  const showDetails = !compact || showPublishHistoryOnly || (isMessagesTab && !!selectedMessage)

  return (
    <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
      <div className="border-b bg-surface-secondary">
        <div className="px-4 py-3 short:py-1">
          <h1 className="text-sm font-semibold text-content-primary mb-3 truncate short:sr-only" title={streamName}>
            Stream: {streamName}
          </h1>
          <StreamTabs streamName={streamName} />
        </div>
      </div>
      {streamDetail && !streamMissing && streamWarnings(streamDetail).map((warning) => (
        <p key={warning} role="status" data-testid="stream-warning" className="border-b border-amber-200 bg-status-warning-bg px-4 py-2 text-sm text-amber-800">
          {warning}
        </p>
      ))}
      {compact && isPublishTab && (
        <div className="border-b bg-surface-primary px-4 py-2">
          <Tabs
            variant="pills"
            label="Publish view"
            className="w-max"
            value={publishPane}
            onChange={(value) => setPublishPane(value as 'compose' | 'history')}
            tabs={[
              { value: 'compose', label: 'Message' },
              { value: 'history', label: 'History' },
            ]}
          />
        </div>
      )}
      <div ref={containerRef} className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Main Content */}
        <div className={`bg-surface-primary flex-col overflow-hidden min-w-0 flex-1 ${showPublishHistoryOnly ? 'hidden' : 'flex'}`}>
          {/* Tab Content */}
          <Outlet context={{
            scope,
            connectionId,
            connectionName: currentConnection?.name,
            streamName,
            streamGone: streamMissing ? (streamDeleted ? 'deleted' : 'missing') : null,
            selectedMessage,
            setSelectedMessage: handleSelectMessage,
            deletedMessage,
            handleOpenMappings,
            subjects: streamDetail && (streamDetail.subjects ?? []),
            streamMaxMsgSize: streamDetail?.config?.max_msg_size,
            streamPublishFeatures: streamDetail?.config
              ? {
                  msgTtl: !!streamDetail.config.allow_msg_ttl,
                  msgSchedules: !!streamDetail.config.allow_msg_schedules,
                  msgCounter: !!streamDetail.config.allow_msg_counter,
                }
              : undefined,
          } satisfies StreamViewOutletContext} />
        </div>

        {/* Right Panel - only for Messages and Publish tabs */}
        {!isFullWidthTab && (
          <>
            {/* Resize handle */}
            <ResizeHandle {...separatorProps} />
            {showDetails && (
              <DetailsPane widthPct={rightPanelPct}>
                {isPublishTab ? (
                  <PublishHistory
                    streamName={streamName}
                    connectionId={connectionId}
                    subjects={streamDetail?.subjects || []}
                    onLoaded={() => setPublishPane('compose')}
                  />
                ) : (
                  <UnifiedMessageViewer
                    streamName={streamName}
                    connectionId={connectionId}
                    selectedMessage={selectedMessage}
                    onOpenMappings={handleOpenMappings}
                    onDeleted={handleDeleted}
                    onResend={handleResend}
                    onClose={compact ? () => handleSelectMessage(null) : undefined}
                    navigation={navigation}
                  />
                )}
              </DetailsPane>
            )}
          </>
        )}
      </div>
    </div>
  )
}
