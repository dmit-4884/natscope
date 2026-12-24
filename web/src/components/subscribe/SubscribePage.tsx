import { useCallback, useEffect, useMemo, useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import type { FeedLink, LiveMessage } from '@/contexts/live'
import { useMappingItems } from '@/contexts/mappings'
import { useDisplayPreferences } from '@/contexts/settings'
import { useAllStreamSubjects, useSubjectStream } from '@/contexts/streams'
import { useResizablePanel } from '@/hooks/useResizablePanel'
import { useSubscribeDraft, withRecentSubjects } from '@/stores/drafts/subscribeDraft'
import type { SelectedMessage } from '@/types/messages'
import { formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { EmptyState, LockClosedIcon, SignalIcon } from '@/components/ui'
import ErrorAlert from '@/components/ui/ErrorAlert'
import { isJetStreamControlReply } from '@/shared/domain/replySubject'
import { AccessDeniedState } from '../common/access/AccessDeniedState'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { DetailsPane } from '../common/DetailsPane'
import { ResizeHandle } from '../common/ResizeHandle'
import UnifiedMessageViewer from '../messages/UnifiedMessageViewer'
import type { ResendDraft } from '../messages/resend'
import { MessageVirtualTable } from '../messages/unified/MessageVirtualTable'
import { LiveLinkNotice } from '../messages/unified/LiveLinkNotice'
import { toSelectedLiveMessage } from '../messages/unified/selectedMessage'
import { buildSubject } from '../streams/publish/subjectPatternUtils'
import { CorePublishDialog, type CorePublishDraft } from './CorePublishDialog'
import { SubjectBar } from './SubjectBar'
import { useSubscribeSession } from './subscribeSession'
import { SubscribeToolbar } from './SubscribeToolbar'
import { filterReceived } from './subscribeUtils'

const NO_COMPARE = () => false
const NOOP = () => {}
const NO_HIGHLIGHT: ReadonlySet<string> = new Set()
/** More fresh messages than this at once would flash the whole list. */
const MAX_HIGHLIGHTED = 3

interface PillProps {
  running: boolean
  hasFeed: boolean
  link: FeedLink
  paused: boolean
  denied: boolean
}

function pillState({ running, hasFeed, link, paused, denied }: PillProps) {
  if (!running) return { label: hasFeed ? 'Stopped' : 'Not subscribed', dot: 'bg-content-muted', text: 'text-content-tertiary', pulse: false }
  if (denied) return { label: 'No permission', dot: null, text: 'text-content-secondary', pulse: false }
  if (link.status === 'stopped') return { label: 'Not live', dot: 'bg-status-error-border', text: 'text-status-error-text', pulse: false }
  if (link.status !== 'live' || link.natsDown) {
    const label = link.status === 'idle' || link.status === 'connecting' ? 'Connecting…' : 'Reconnecting…'
    return { label, dot: 'bg-status-warning-border', text: 'text-status-warning-text', pulse: true }
  }
  if (paused) return { label: 'Paused', dot: 'bg-status-warning-border', text: 'text-status-warning-text', pulse: false }
  return { label: 'Live', dot: 'bg-status-success-border', text: 'text-status-success-text', pulse: true }
}

function StatusPill(props: PillProps) {
  const state = pillState(props)
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-primary px-2.5 py-1 text-xs font-medium ${state.text}`}
      data-testid="subscribe-status"
    >
      {state.dot ? (
        <span aria-hidden="true" className={`w-2 h-2 rounded-full ${state.dot} ${state.pulse ? 'animate-pulse motion-reduce:animate-none' : ''}`} />
      ) : (
        <LockClosedIcon className="w-3 h-3" />
      )}
      {state.label}
    </span>
  )
}

export default function SubscribePage() {
  const { connectionId, handleOpenMappings } = useOutletContext<ConnectionOutletContext>()
  const [draft, updateDraft] = useSubscribeDraft(connectionId)
  const session = useSubscribeSession()
  const { running, allDenied, start, stop, feed, live, query, setQuery, subjectFilter, setSubjectFilter, selected, setSelected } = session
  const [dialog, setDialog] = useState<{ mode: 'resend' | 'reply'; initial: CorePublishDraft } | null>(null)
  useEffect(() => stop, [stop])

  const display = useDisplayPreferences()
  const { data: mappings = [] } = useMappingItems()
  const { rightPanelPct, containerRef, separatorProps } = useResizablePanel()

  const allStreamSubjects = useAllStreamSubjects(connectionId)
  // KV and object buckets are streams on $ subjects; they stay typeable but are not worth suggesting first.
  const streamSubjects = useMemo(() => allStreamSubjects.filter((s) => !s.startsWith('$')), [allStreamSubjects])
  const suggestions = useMemo(
    () => [...new Set([...draft.recentSubjects, ...mappings.map((m) => m.pattern), ...streamSubjects])],
    [draft.recentSubjects, mappings, streamSubjects],
  )

  const visible = useMemo(
    () => filterReceived(live.rows, query, subjectFilter, session.muted),
    [live.rows, query, subjectFilter, session.muted],
  )

  const filtering = query.trim() !== '' || subjectFilter !== null

  // A subject added while the subscription runs is listened to at once, so it is a recent one too.
  const { subjects: listed, recentSubjects } = draft
  const onSubjectsChange = useCallback(
    (subjects: string[]) => {
      const added = running ? subjects.filter((s) => !listed.includes(s)) : []
      updateDraft({ subjects, ...(added.length > 0 && { recentSubjects: withRecentSubjects(recentSubjects, added) }) })
    },
    [updateDraft, running, listed, recentSubjects],
  )

  const streamOf = useSubjectStream(connectionId)
  /** The stream that answered the message with a confirmation, so that nobody waits for a reply any more. */
  const confirmedBy = useCallback(
    (subject: string) => {
      const stream = streamOf(subject)
      return stream && !stream.config.no_ack ? stream.name : null
    },
    [streamOf],
  )
  const isRequest = useCallback(
    (msg: LiveMessage) => !!msg.reply && !isJetStreamControlReply(msg.reply) && confirmedBy(msg.subject) === null,
    [confirmedBy],
  )
  const selectedStream = selected?.reply ? confirmedBy(selected.subject) : null

  const clear = () => {
    feed.clear()
    setSelected(null)
    setSubjectFilter(null)
  }

  const selectLive = useCallback((msg: LiveMessage) => setSelected(toSelectedLiveMessage(msg)), [setSelected])
  const closeDetails = useCallback(() => setSelected(null), [setSelected])

  const openResend = useCallback((d: ResendDraft) => {
    setDialog({
      mode: 'resend',
      initial: { ...d, subject: buildSubject(d.pattern, d.wildcards), payload: d.messageJson },
    })
  }, [])

  const openReply = useCallback((message: SelectedMessage) => {
    if (!message.reply) return
    setDialog({
      mode: 'reply',
      initial: {
        subject: message.reply,
        payload: '',
        headers: [],
        requestType: message.decodedType,
        requestSourceId: message.decodedSourceId,
      },
    })
  }, [])

  const hasFeed = running || live.rows.length > 0
  const isCompact = display.density === 'compact'

  const list = () => {
    if (allDenied) {
      return (
        <AccessDeniedState
          check={{ status: 'denied', operation: 'subscribe', subject: live.deniedSubjects.join(', ') }}
          title="No permission to subscribe"
          description={`The server refused ${live.deniedSubjects.length === 1 ? 'the subject' : 'every subject'} in this subscription for your NATS user.`}
        />
      )
    }
    if (live.rows.length === 0) {
      return (
        <div className="flex-1 flex items-center justify-center">
          <EmptyState
            icon={<SignalIcon className="w-full h-full" />}
            {...(live.link.status === 'stopped' || live.link.status === 'reconnecting'
              ? { title: 'Not live', description: 'New messages do not appear here now. The line above says why.' }
              : live.paused && live.waiting > 0
                ? { title: 'Paused', description: `${plural(live.waiting, 'message', undefined, formatCount)} came meanwhile. Press Resume to see them.` }
                : { title: 'Waiting for messages…', description: `Listening on ${draft.subjects.join(', ')}. Only messages published from now on show up.` })}
          />
        </div>
      )
    }
    if (visible.length === 0) {
      return (
        <div className="flex-1 flex items-center justify-center">
          <EmptyState title="No received message matches" description="Clear the search, pick another subject or unmute one." />
        </div>
      )
    }
    return (
      <MessageVirtualTable
        messages={visible}
        mode="realtime"
        selectedMessageId={selected?.id}
        newMessageIds={live.fresh.size > MAX_HIGHLIGHTED ? NO_HIGHLIGHT : live.fresh}
        compareMode={false}
        isCompareSelected={NO_COMPARE}
        compact={isCompact}
        streamName=""
        connectionId={connectionId}
        timestampFormat={display.timestampFormat as 'relative' | 'absolute' | 'iso'}
        showSequence={false}
        showPayload
        isRequest={isRequest}
        autoScroll={display.autoScrollLive}
        onSelectHistory={NOOP}
        onSelectLive={selectLive}
        onCompareSelect={NOOP}
      />
    )
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-surface-primary">
      <div className="px-4 border-b border-border py-3 sm:px-6 sm:pt-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-content-primary">Subscribe</h1>
            <p className="hidden text-sm text-content-tertiary mt-0.5 sm:block">
              Watch messages live as they are published. The list starts when you subscribe; earlier messages are not shown.
            </p>
          </div>
          <StatusPill
            running={running}
            hasFeed={hasFeed}
            link={live.link}
            paused={live.paused}
            denied={allDenied}
          />
        </div>
        <SubjectBar
          subjects={draft.subjects}
          onSubjectsChange={onSubjectsChange}
          deniedSubjects={running ? live.deniedSubjects : []}
          suggestions={suggestions}
          recentSubjects={draft.recentSubjects}
          streamSubjects={streamSubjects}
          running={running}
          onStart={start}
          onStop={stop}
          showQuickAdd={!running}
        />
        {draft.subjects.includes('>') && (
          <p className="mt-2 text-xs text-content-tertiary">
            Natscope hides subjects starting with $ (such as $JS, $SYS, $KV) and _INBOX under &gt;. Add them by name to see them.
          </p>
        )}
      </div>

      {!hasFeed ? (
        <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center">
          <EmptyState
            size="lg"
            icon={<SignalIcon className="w-full h-full" />}
            title="Nothing to show yet"
            description="Type a subject above and press Enter, or pick one of the suggestions. Messages appear here as soon as somebody publishes them."
          />
        </div>
      ) : (
        <div ref={containerRef} className="relative flex flex-1 min-h-0 overflow-hidden">
          <section aria-label="Received messages" className="flex-1 min-w-0 flex flex-col">
            {!allDenied && (
              <SubscribeToolbar
                query={query}
                onQueryChange={setQuery}
                live={live}
                matching={filtering ? visible.length : null}
                subjectFilter={subjectFilter}
                onSubjectFilterChange={setSubjectFilter}
                muted={session.muted}
                onMute={session.mute}
                onUnmute={session.unmute}
                running={running}
                onTogglePause={() => (live.paused ? feed.resume() : feed.pause())}
                onClear={clear}
                onLiveLimitChange={(limit) => feed.setLimit(limit)}
                displayRate={session.displayRate}
            preferredRate={session.preferredRate}
                onDisplayRateChange={session.setDisplayRate}
              />
            )}
            {!running && (
              <div className="px-4 py-2 border-b bg-surface-secondary text-xs text-content-secondary" data-testid="subscribe-stopped">
                Stopped. The received messages stay here; press Subscribe to listen again.
              </div>
            )}
            {running && !allDenied && <LiveLinkNotice link={live.link} onConnect={session.connect} />}
            {live.problem && (
              <div className="px-4 py-2">
                <ErrorAlert message={live.problem} />
              </div>
            )}
            {list()}
          </section>
          {selected && (
            <>
              <ResizeHandle {...separatorProps} />
              <DetailsPane widthPct={rightPanelPct}>
                <UnifiedMessageViewer
                  streamName={null}
                  connectionId={connectionId}
                  selectedMessage={selected}
                  onOpenMappings={handleOpenMappings}
                  onResend={openResend}
                  onReply={openReply}
                  noReplyReason={
                    selectedStream && `Nobody waits for a reply: the stream ${selectedStream} stored the message and confirmed that to its sender`
                  }
                  onClose={closeDetails}
                />
              </DetailsPane>
            </>
          )}
        </div>
      )}

      {dialog && (
        <CorePublishDialog
          connectionId={connectionId}
          mode={dialog.mode}
          initial={dialog.initial}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
