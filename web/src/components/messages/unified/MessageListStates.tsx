import { EmptyState, InfoIcon, Spinner, WarningIcon } from '@/components/ui'
import type { FeedState } from '@/contexts/live'
import type { AccessCheck } from '@/shared/domain/access'
import { formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { AccessDeniedState } from '../../common/access/AccessDeniedState'

export function NoStreamSelected() {
  return <div className="p-4 text-content-tertiary text-sm">Select a stream to view messages</div>
}

export function MessagesLoading() {
  return (
    <div className="flex-1 flex items-center justify-center text-content-tertiary reveal-after-delay">
      <div className="text-center">
        <Spinner isDecorative className="mx-auto h-8 w-8 text-content-muted mb-3" />
        <p className="text-sm">Loading messages...</p>
      </div>
    </div>
  )
}

const MESSAGES_ICON = (
  <svg className="w-full h-full" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={2}
      d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z"
    />
  </svg>
)

export function EmptyMessagesState({ subjectFilter }: { subjectFilter: string }) {
  return (
    <div className="flex-1 flex items-center justify-center">
      <EmptyState
        icon={MESSAGES_ICON}
        title={subjectFilter ? `No messages match “${subjectFilter}”` : 'No messages found'}
        description={
          subjectFilter ? 'Clear the subject filter or widen the pattern.' : 'This stream has no messages in the selected range.'
        }
      />
    </div>
  )
}

function emptyFeedText({ link, paused, waiting, counts }: FeedState, filtered: boolean): { title: string; description: string } {
  if (paused) {
    return waiting > 0
      ? { title: 'Paused', description: `${plural(waiting, 'message', undefined, formatCount)} came meanwhile. Press Resume to see them.` }
      : { title: 'Paused', description: 'New messages wait until you press Resume.' }
  }
  if (link.status === 'live' || link.status === 'connecting') {
    if (!filtered) return { title: 'Waiting for messages…', description: 'New messages appear here as they are published.' }
    const hidden = counts.filtered > 0 ? ` The filter has hidden ${plural(counts.filtered, 'message', undefined, formatCount)} so far.` : ''
    return { title: 'No new message matches the filter yet', description: `Those that do appear here as they are published.${hidden}` }
  }
  return { title: 'Not live', description: 'New messages do not appear here now. The line above says why.' }
}

/** What stands in place of the messages when the NATS user may not read them. */
export function MessagesDenied({ access, title, onRetry, retrying }: { access: AccessCheck; title: string; onRetry: () => void; retrying?: boolean }) {
  return (
    <AccessDeniedState
      check={access}
      title={title}
      description="Natscope asks JetStream for the messages, and the server refused that to your NATS user."
      hint={
        access.subject.includes('.CONSUMER.')
          ? 'Without the right to create consumers, set the fetch method to Direct in Preferences: Natscope then reads messages one by one.'
          : undefined
      }
      onRetry={onRetry}
      retrying={retrying}
    />
  )
}

/** What a live view shows in place of messages. */
export function EmptyFeedState({ feed, filtered, onConnect }: { feed: FeedState; filtered: boolean; onConnect: () => void }) {
  const { link } = feed
  if (link.status === 'stopped' && link.access) {
    return <MessagesDenied access={link.access} title="No permission to watch this stream" onRetry={onConnect} />
  }
  return (
    <div className="flex-1 flex items-center justify-center">
      <EmptyState icon={MESSAGES_ICON} {...emptyFeedText(feed, filtered)} />
    </div>
  )
}

export function WorkQueueWarning({ onSwitchToRealtime }: { onSwitchToRealtime: () => void }) {
  return (
    <div className="px-4 py-2 bg-status-warning-bg border-b border-amber-200 flex items-center gap-2">
      <WarningIcon className="w-4 h-4 text-status-warning-text shrink-0" />
      <span className="text-sm text-amber-800">
        <strong>WorkQueue stream:</strong> Messages are deleted after acknowledgment by consumers. History may be empty
        or limited.{' '}
        <button onClick={onSwitchToRealtime} className="text-amber-700 underline hover:text-amber-900">
          Switch to Realtime
        </button>{' '}
        to see messages as they flow through.
      </span>
    </div>
  )
}

/** On a stream that drops finished messages, some are gone before natscope can read them. */
export function UnnumberedNotice() {
  return (
    <div className="px-4 py-2 bg-accent-light border-b border-blue-200 flex items-start gap-2 text-xs text-blue-800">
      <InfoIcon className="w-4 h-4 mt-0.5 text-accent shrink-0" />
      <span>
        The consumers of this stream decide what it keeps, so Natscope watches it without one and takes no message from them. A
        message they finish at once shows without its number and is not in History.
      </span>
    </div>
  )
}
