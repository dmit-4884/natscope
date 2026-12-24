import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Outlet, useParams, useOutletContext, useSearchParams, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { getErrorMessage } from '@/api/errors'
import { useConnectionPaths } from '@/contexts/connection'
import { isMessageGone, OtherMessageError } from '@/contexts/messages'
import { useMessagesPolicy } from '@/contexts/settings'
import { streamKeys, useConsumers, useStreamDetail, useStreamRelations } from '@/contexts/streams'
import type { StreamScope } from '@/stores/drafts/draftStore'
import { useOpenMessage } from '@/stores/drafts/messagesView'
import { hasPublishDraft, loadPublishDraft } from '@/stores/drafts/publishDraft'
import { streamNameOf } from '@/utils/paths'
import { toast } from '@/utils/toast'
import { useCompactLayout } from '@/hooks/useMediaQuery'
import { useResizablePanel } from '@/hooks/useResizablePanel'
import { buttonClassName, Tabs } from '@/components/ui'
import type { DeletedMessage, SelectedMessage } from '@/types/messages'
import { useMessageNavigation } from '../messages/unified/useMessageNavigation'
import UnifiedMessageViewer from '../messages/UnifiedMessageViewer'
import type { ResendDraft } from '../messages/resend'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { DetailsPane } from '../common/DetailsPane'
import { ResourceNotFound } from '../common/ResourceNotFound'
import { ResizeHandle } from '../common/ResizeHandle'
import PublishHistory from './PublishHistory'
import StreamTabs from './StreamTabs'
import { isStreamNotFound } from './streamErrors'
import { streamWarnings } from './streamWarnings'
import { messageLink } from './messageLink'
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
  handleOpenMappings: ConnectionOutletContext['handleOpenMappings']
  /** Undefined until the stream loads. */
  subjects?: string[]
  /** Stream's max_msg_size limit in bytes (0/undefined = unlimited). */
  streamMaxMsgSize?: number
  /** The stream does not confirm messages. */
  streamWithoutAck?: boolean
  /** Stream flags that gate JetStream publish options; undefined until the stream loads. */
  streamPublishFeatures?: StreamPublishFeatures
}

/** Router state of a message opened over the list on a narrow screen. */
interface MessageStep {
  coversList: true
}

export default function StreamView() {
  const streamName = streamNameOf(useParams())
  const { connectionId, currentConnection, handleOpenMappings } = useOutletContext<ConnectionOutletContext>()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const paths = useConnectionPaths()
  const scope: StreamScope = useMemo(() => ({ connectionId, streamName: streamName ?? '' }), [connectionId, streamName])

  const { selected: selectedMessage, navQuery, select } = useOpenMessage(scope)

  const { rightPanelPct, containerRef, separatorProps } = useResizablePanel()
  const compact = useCompactLayout()
  const [publishPane, setPublishPane] = useState<'compose' | 'history'>('compose')

  const { data: streamDetail, error: streamError } = useStreamDetail(streamName ?? null, connectionId)
  useStreamRelations(connectionId)
  useConsumers(connectionId ?? undefined, streamName)

  const location = useLocation()
  /** On a narrow screen an open message covers the list, so it is a step of its own that Back leaves. */
  const coversList = compact && !searchParams.has('msg')
  const isOwnStep = (location.state as MessageStep | null)?.coversList === true
  const setLink = useCallback(
    (link: string | null) => {
      if (!link && isOwnStep) {
        navigate(-1)
        return
      }
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (link) params.set('msg', link)
          else params.delete('msg')
          return params
        },
        coversList ? { state: { coversList } satisfies MessageStep } : { replace: true, state: location.state as unknown },
      )
    },
    [setSearchParams, navigate, coversList, isOwnStep, location.state],
  )
  const action = useNavigationType()
  const link = searchParams.get('msg')
  useEffect(() => {
    if (action === 'POP' && link === null) select(null)
  }, [action, link, location.key, select])

  // The address names the open message, so that it can be shared and survives a reload.
  const handleSelectMessage = useCallback(
    (msg: SelectedMessage | null) => {
      select(msg)
      setLink(msg && messageLink(msg))
    },
    [select, setLink],
  )

  const openNumber = (sequence: number) => {
    select(null)
    setLink(String(sequence))
  }

  const [deletedMessage, setDeletedMessage] = useState<DeletedMessage | null>(null)
  const handleDeleted = (message: DeletedMessage) => {
    setDeletedMessage(message)
    handleSelectMessage(null)
  }

  const dropLinkedMessage = useCallback(
    (sequence: number, error: unknown) => {
      if (isMessageGone(error)) toast.error(`This stream has no message #${sequence}`)
      else if (error instanceof OtherMessageError) toast.error(`The message the address names is not in this stream: ${error.message}`)
      else toast.error(getErrorMessage(error))
      handleSelectMessage(null)
    },
    [handleSelectMessage],
  )
  useLinkedMessage({
    connectionId: connectionId || null,
    streamName: streamName ?? null,
    param: link,
    selected: selectedMessage,
    maxPayloadBytes: useMessagesPolicy().maxPayloadBytesInList,
    // A link by number alone gets the time of the message it opened.
    onFound: handleSelectMessage,
    onMissing: dropLinkedMessage,
  })

  // Edit & resend: fill the publish draft from a message, then jump to the
  // Publish tab.
  const handleResend = useCallback(
    ({ pattern, ...draft }: ResendDraft) => {
      const undo = loadPublishDraft(scope, pattern, draft)
      toast.success('The message is in the publish form', { action: { label: 'Undo', onClick: undo } })
      navigate(paths.stream(scope.streamName, 'publish'))
    },
    [scope, paths, navigate],
  )

  // Determine current tab from URL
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
    navQuery,
    onSelectMessage: handleSelectMessage,
    keyboardEnabled: isMessagesTab && !!selectedMessage,
  })

  if (!connectionId || !streamName) {
    return null
  }

  const unsentMessage = streamMissing && hasPublishDraft(scope)
  if (streamMissing && !(isPublishTab && unsentMessage)) {
    return (
      <ResourceNotFound noun="stream" name={streamName} deleted={streamDeleted} back={{ to: paths.streams, label: 'Back to streams' }}>
        {unsentMessage && (
          <Link to={paths.stream(streamName, 'publish')} className={buttonClassName('secondary')}>
            Open your unsent message
          </Link>
        )}
      </ResourceNotFound>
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
            streamWithoutAck: streamDetail?.config?.no_ack,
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
                    onLoaded={() => setPublishPane('compose')}
                  />
                ) : (
                  <UnifiedMessageViewer
                    streamName={streamName}
                    connectionId={connectionId}
                    selectedMessage={selectedMessage}
                    onOpenMappings={handleOpenMappings}
                    onDeleted={handleDeleted}
                    onOpenNumber={openNumber}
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
