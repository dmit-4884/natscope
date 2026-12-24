import { Link } from 'react-router-dom'
import { getAccessDenial, getErrorMessage } from '@/api/errors'
import { buttonClassName, Spinner } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { useNextMessage } from '@/contexts/messages'
import { describePermission } from '@/shared/domain/access'
import type { ConsumerInfo, Message, StreamInfo } from '@/types/nats'
import { isPlainClick } from '@/utils/clicks'
import { cn } from '@/utils/cn'
import { formatDateTime } from '@/utils/formatters'
import { sequenceLabel } from '@/shared/domain/sequence'
import { useConnectionPaths } from '@/contexts/connection'
import { messageLink } from '../messageLink'
import { lostMessages, sequenceRange } from './consumerHealth'
import { getFilterSubjectsArray } from './consumerUtils'

interface Props {
  connectionId: string
  streamName: string
  consumer: ConsumerInfo
  stream?: StreamInfo
  onOpenMessage: (message: Message) => void
}

interface SpotProps {
  label: string
  hint: string
  idle: string
  startSeq: number | null
  lastSeq?: number
  connectionId: string
  streamName: string
  subjects: string[]
  onOpenMessage: (message: Message) => void
}

function Spot({ label, hint, idle, startSeq, lastSeq, connectionId, streamName, subjects, onOpenMessage }: SpotProps) {
  const paths = useConnectionPaths()
  const { data: message, error, isLoading } = useNextMessage(connectionId, streamName, startSeq, subjects)

  const value = () => {
    if (startSeq == null) return <span className="text-content-tertiary">{idle}</span>
    if (isLoading) return <Spinner size="sm" />
    if (error) {
      const denial = getAccessDenial(error)
      return (
        <span className="text-status-error-text">
          {denial ? `No permission to ${describePermission(denial)}` : `Could not read it: ${getErrorMessage(error)}`}
        </span>
      )
    }
    if (!message || (lastSeq != null && message.sequence > lastSeq)) {
      return <span className="text-content-tertiary">It is no longer in the stream.</span>
    }
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        <span className="font-mono font-medium text-content-primary">#{sequenceLabel(message)}</span>
        <span className="font-mono text-content-secondary break-all" title={message.subject}>
          {message.subject}
        </span>
        <span className="text-content-tertiary whitespace-nowrap">{formatDateTime(message.timestamp)}</span>
        <Link
          to={paths.stream(streamName, 'messages', { msg: messageLink(message) ?? undefined })}
          className={cn(buttonClassName('ghost', 'sm'), 'ml-auto shrink-0')}
          aria-label={`Open message #${sequenceLabel(message)}`}
          onClick={(event) => {
            if (!isPlainClick(event)) return
            event.preventDefault()
            onOpenMessage(message)
          }}
        >
          Open
        </Link>
      </span>
    )
  }

  return (
    <div className="flex flex-col gap-1 py-1.5 text-sm min-h-9 sm:flex-row sm:items-center sm:gap-3">
      <Tooltip content={hint}>
        <span className="w-fit shrink-0 sm:w-44 text-content-tertiary cursor-help underline decoration-dotted underline-offset-2" tabIndex={0}>
          {label}
        </span>
      </Tooltip>
      <div className="min-w-0 sm:flex-1">{value()}</div>
    </div>
  )
}

export function ConsumerPosition({ connectionId, streamName, consumer, stream, onOpenMessage }: Props) {
  const lost = lostMessages(consumer, stream)
  const subjects = getFilterSubjectsArray(consumer)
  const delivered = consumer.delivered?.stream_seq ?? 0
  const ackFloor = consumer.ack_floor?.stream_seq ?? 0

  return (
    <div className="bg-surface-primary rounded-lg border" data-testid="consumer-position">
      <div className="px-4 py-3 border-b bg-surface-secondary">
        <h3 className="font-medium text-content-primary">Where it is</h3>
      </div>
      <div className="px-4 py-2">
        <Spot
          label="Oldest waiting for ack"
          hint="The first delivered message no client has acknowledged; the consumer cannot move its ack floor past it"
          idle="Nothing is waiting for an ack."
          startSeq={consumer.num_ack_pending > 0 ? ackFloor + 1 : null}
          lastSeq={delivered}
          connectionId={connectionId}
          streamName={streamName}
          subjects={subjects}
          onOpenMessage={onOpenMessage}
        />
        {consumer.num_ack_pending > 0 && (consumer.config?.max_deliver ?? 0) > 0 && (
          <p className="pb-1 text-xs text-content-muted">
            With a delivery limit, it may be a message that ran out of delivery attempts: the server reports no floor past
            it until every later message is acknowledged.
          </p>
        )}
        <Spot
          label="Next to deliver"
          hint="The next new message for this consumer; redeliveries of unacknowledged messages go out before it"
          idle="Nothing left to deliver."
          startSeq={consumer.num_pending > 0 ? delivered + 1 : null}
          connectionId={connectionId}
          streamName={streamName}
          subjects={subjects}
          onOpenMessage={onOpenMessage}
        />
        <p className="mt-1 text-xs text-content-muted" data-testid="consumer-floor">
          {(consumer.delivered?.consumer_seq ?? 0) === 0
            ? 'Nothing delivered yet'
            : `Delivered up to #${delivered} · ${(consumer.ack_floor?.consumer_seq ?? 0) === 0 ? 'nothing done in order yet' : `done up to #${ackFloor}`}`}
        </p>
        {lost && (
          <p className="mt-1 text-xs text-status-warning-text" data-testid="consumer-lost">
            {lost[0] === lost[1] ? 'Message' : 'Messages'} {sequenceRange(lost)} left the stream before this consumer reached{' '}
            {lost[0] === lost[1] ? 'it' : 'them'}.
          </p>
        )}
      </div>
    </div>
  )
}
