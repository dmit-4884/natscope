import { useState } from 'react'
import { Link } from 'react-router-dom'
import { getAccessDenial, getErrorMessage } from '@/api/errors'
import { Badge, ChevronDownIcon, ChevronUpIcon, RefreshIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { useConsumers, useStreamDetail } from '@/contexts/streams'
import { describePermission } from '@/shared/domain/access'
import { plural } from '@/utils/plural'
import { useConnectionPaths } from '@/contexts/connection'
import { messageFates, type FateState } from '../streams/consumers/messageFate'
import type { StoredState } from './useViewedMessage'

interface Props {
  connectionId: string
  streamName: string
  message: { sequence: number; subject: string; timestamp: number }
  stored: StoredState
}

const GONE =
  'The positions of the consumers say nothing about it now: one of them may have finished it, or it was deleted, purged or expired.'

const STATE_ORDER: FateState[] = [
  'done',
  'done_or_skipped',
  'skipped',
  'delivered',
  'delivered_or_skipped',
  'awaiting_ack',
  'awaiting_or_skipped',
  'not_delivered',
  'not_delivered_or_skipped',
]

const SUMMARY: Record<FateState, string> = {
  done: 'done',
  done_or_skipped: 'done or skipped',
  skipped: 'skipped',
  delivered: 'delivered',
  delivered_or_skipped: 'delivered or skipped',
  awaiting_ack: 'waiting for ack',
  awaiting_or_skipped: 'waiting for ack or skipped',
  not_delivered: 'not delivered yet',
  not_delivered_or_skipped: 'not delivered yet or skipped',
}

const BADGE: Record<FateState, 'success' | 'warning' | 'primary' | 'default'> = {
  done: 'success',
  done_or_skipped: 'default',
  skipped: 'default',
  delivered: 'success',
  delivered_or_skipped: 'default',
  awaiting_ack: 'warning',
  awaiting_or_skipped: 'default',
  not_delivered: 'primary',
  not_delivered_or_skipped: 'default',
}

export function MessageConsumers({ connectionId, streamName, message, stored }: Props) {
  const paths = useConnectionPaths()
  const [open, setOpen] = useState(false)
  const { data: consumers, error, isLoading, isFetching, refetch } = useConsumers(connectionId, streamName)
  const { data: stream } = useStreamDetail(streamName, connectionId)
  // The state of the stream is read again and again, and a purge shows there first.
  const isGone = stored.is === 'gone' || message.sequence < (stream?.state?.first_seq ?? 0)

  // It has just come from the stream, so it counts as there while that is being checked.
  const isKnown = stored.is === 'here' || stored.is === 'checking'

  const summary = () => {
    if (isGone) return 'unknown, the message is no longer in the stream'
    if (isLoading) return 'checking…'
    if (error) {
      const denial = getAccessDenial(error)
      return denial ? `hidden, no permission to ${describePermission(denial)}` : `could not be read (${getErrorMessage(error)})`
    }
    if (!consumers || consumers.length === 0) return 'no consumer reads this stream'
    if (!isKnown) return `could not be checked (${getErrorMessage(stored.error)})`
    const { fates } = messageFates(consumers, message)
    if (fates.length === 0) return 'none takes this subject'
    return STATE_ORDER.flatMap((state) => {
      const count = fates.filter((f) => f.state === state).length
      return count > 0 ? [`${count} ${SUMMARY[state]}`] : []
    }).join(' · ')
  }

  const result = isKnown && !isGone && consumers && consumers.length > 0 ? messageFates(consumers, message) : null
  const expandable = !!result && (result.fates.length > 0 || result.unrelated > 0)

  const toggle = () => {
    if (!open) {
      void refetch()
      stored.recheck()
    }
    setOpen(!open)
  }

  return (
    <div className="px-4 py-2 bg-surface-primary border-b text-xs" data-testid="message-consumers">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggle}
          disabled={!expandable}
          aria-expanded={open}
          className="flex items-center gap-1.5 min-w-0 text-left text-content-secondary hover:text-content-primary disabled:hover:text-content-secondary disabled:cursor-default"
        >
          {expandable &&
            (open ? <ChevronUpIcon className="w-3.5 h-3.5 shrink-0" /> : <ChevronDownIcon className="w-3.5 h-3.5 shrink-0" />)}
          <span className="font-medium text-content-tertiary">Consumers:</span>
          <span className="truncate">{summary()}</span>
        </button>
        {open && expandable && (
          <Tooltip content="Read the consumer positions again">
            <button
              type="button"
              onClick={() => {
                void refetch()
                stored.recheck()
              }}
              aria-label="Refresh consumer positions"
              className="ml-auto p-1 rounded text-content-muted hover:text-content-primary hover:bg-surface-hover"
            >
              <RefreshIcon className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            </button>
          </Tooltip>
        )}
      </div>
      {isGone && <p className="mt-1 pl-5 text-content-tertiary">{GONE}</p>}
      {open && result && (
        <div className="mt-2 pl-5">
          <ul className="space-y-1">
            {result.fates.map((fate) => (
              <li key={fate.consumer.name} className="flex items-center gap-2 min-w-0">
                <Link
                  to={paths.stream(streamName, 'consumers', { consumer: fate.consumer.name })}
                  className="font-mono text-accent hover:text-accent-text truncate"
                >
                  {fate.consumer.name}
                </Link>
                <Tooltip content={fate.detail}>
                  <Badge variant={BADGE[fate.state]} size="sm">
                    {fate.label}
                    <span className="sr-only">: {fate.detail}</span>
                  </Badge>
                </Tooltip>
              </li>
            ))}
          </ul>
          {result.unrelated > 0 && (
            <p className="mt-1.5 text-content-muted">
              Not for {plural(result.unrelated, 'other consumer')}: the filter leaves {message.subject} out.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
