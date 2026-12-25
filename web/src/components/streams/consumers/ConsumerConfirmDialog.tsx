import { NS_PER_MINUTE } from '@/utils/duration'
import { DurationField, Int64Field } from '@/components/ui'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import type { ConsumerInfo } from '@/types/nats'
import { formatCount } from '@/utils/formatters'
import { UINT64_MAX, type Int } from '@/utils/numbers'
import { plural } from '@/utils/plural'

export const DEFAULT_PAUSE_NS = 5 * NS_PER_MINUTE
const MAX_PAUSE_NS = 365 * 24 * 60 * NS_PER_MINUTE

const RESETTABLE_TO_SEQUENCE = new Set(['all', 'by_start_sequence', 'by_start_time'])

type ConsumerConfirmType = 'delete' | 'pause' | 'reset'

export interface ConsumerConfirmAction {
  type: ConsumerConfirmType
  consumer: ConsumerInfo
  /** Pause only. */
  pauseNs?: number
  /** Reset only; null keeps the ack floor. */
  resetSequence?: Int | null
}

interface Props {
  action: ConsumerConfirmAction
  onChange: (next: ConsumerConfirmAction) => void
  onCancel: () => void
  onConfirm: () => Promise<void>
  /** What the stream keeps its messages for. */
  retention?: string
  /** Delete only: skips this question from now on. */
  onDontAskAgain: () => void
}

const VERBS: Record<ConsumerConfirmType, string> = { delete: 'Delete', pause: 'Pause', reset: 'Reset' }

export function ConsumerConfirmDialog({ action, retention, onChange, onCancel, onConfirm, onDontAskAgain }: Props) {
  const verb = VERBS[action.type]
  const name = <strong className="break-all">{action.consumer.name}</strong>
  const { delivered, num_pending: pending, num_ack_pending: unacked } = action.consumer

  if (action.type === 'delete') {
    return (
      <ConnectionConfirm
        isOpen
        title={`${verb} Consumer`}
        description={
          <>
            <p>
              This deletes the consumer {name} with its position
              {(delivered?.consumer_seq ?? 0) > 0 && ` (it has delivered up to message #${delivered!.stream_seq})`}.
            </p>
            {pending + unacked > 0 && (
              <p className="mt-2">
                {pending > 0 && <>{plural(pending, 'message has', 'messages have', formatCount)} not been delivered yet. </>}
                {unacked > 0 && <>{plural(unacked, 'message waits', 'messages wait', formatCount)} for an ack.</>}
              </p>
            )}
            {retention === 'interest' && (
              <p className="mt-2">
                The stream keeps a message only while some consumer still wants it, so what waits for this one alone is deleted too.
              </p>
            )}
            <p className="mt-2">
              A consumer created again under this name starts anew: with deliver policy all it delivers the whole stream once more, with
              new it leaves out what is waiting now.
            </p>
          </>
        }
        confirmLabel={verb}
        tone="danger"
        onDontAskAgain={onDontAskAgain}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    )
  }

  if (action.type === 'reset') {
    const canSeek = RESETTABLE_TO_SEQUENCE.has(action.consumer.config?.deliver_policy ?? 'all')
    return (
      <ConnectionConfirm
        isOpen
        title={`${verb} Consumer`}
        description={
          <span>
            This will reset the delivery state of the consumer {name}: pending and redelivery state are cleared and
            unacknowledged messages are delivered again.
          </span>
        }
        confirmLabel={verb}
        tone="warning"
        extra={
          <div>
            <label htmlFor="consumer-reset-sequence" className="block text-sm font-medium text-gray-700 mb-1">
              Start from stream sequence (optional)
            </label>
            <Int64Field
              id="consumer-reset-sequence"
              optional
              min={1}
              max={UINT64_MAX}
              placeholder="Keep the ack floor"
              disabled={!canSeek}
              value={action.resetSequence ?? null}
              onChange={(resetSequence) => onChange({ ...action, resetSequence })}
            />
            {!canSeek && (
              <p className="text-xs text-content-tertiary mt-1">
                Only consumers delivering all messages, or from a start sequence or time, can reset to a sequence.
              </p>
            )}
          </div>
        }
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    )
  }

  return (
    <ConnectionConfirm
      isOpen
      title={`${verb} Consumer`}
      description={
        <span>This will pause the consumer {name}. Messages will not be delivered until resumed.</span>
      }
      confirmLabel={verb}
      tone="warning"
      extra={
        <div>
          <label htmlFor="consumer-pause-duration" className="block text-sm font-medium text-gray-700 mb-1">
            Pause for
          </label>
          <DurationField
            id="consumer-pause-duration"
            required
            min={NS_PER_MINUTE}
            max={MAX_PAUSE_NS}
            value={action.pauseNs ?? DEFAULT_PAUSE_NS}
            onChange={(pauseNs) => onChange({ ...action, pauseNs })}
          />
        </div>
      }
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  )
}
