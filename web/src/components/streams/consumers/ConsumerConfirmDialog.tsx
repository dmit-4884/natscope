import { DurationField, Int64Field } from '@/components/ui'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import { DontAskAgainCheckbox } from '@/components/common/DontAskAgainCheckbox'
import type { ConsumerInfo } from '@/types/nats'
import { UINT64_MAX, type Int } from '@/utils/numbers'

const MINUTE = 60_000_000_000
export const DEFAULT_PAUSE_NS = 5 * MINUTE
const MAX_PAUSE_NS = 365 * 24 * 60 * MINUTE

const RESETTABLE_TO_SEQUENCE = new Set(['all', 'by_start_sequence', 'by_start_time'])

type ConsumerConfirmType = 'delete' | 'pause' | 'reset'

export interface ConsumerConfirmAction {
  type: ConsumerConfirmType
  consumer: ConsumerInfo
  /** Pause only. */
  pauseNs?: number
  /** Reset only; null keeps the ack floor. */
  resetSequence?: Int | null
  /** Delete only: persist "skip this confirmation next time". */
  dontAskAgain?: boolean
}

interface Props {
  action: ConsumerConfirmAction
  onChange: (next: ConsumerConfirmAction) => void
  onCancel: () => void
  onConfirm: () => Promise<void>
}

const VERBS: Record<ConsumerConfirmType, string> = { delete: 'Delete', pause: 'Pause', reset: 'Reset' }

/**
 * Consumers are recoverable, so delete uses a simple confirm (+
 * don't-ask-again), not type-to-confirm.
 */
export function ConsumerConfirmDialog({ action, onChange, onCancel, onConfirm }: Props) {
  const verb = VERBS[action.type]
  const name = <strong className="break-all">{action.consumer.name}</strong>

  if (action.type === 'delete') {
    return (
      <ConnectionConfirm
        isOpen
        title={`${verb} Consumer`}
        description={<span>This will delete the consumer {name}. It can be recreated if needed.</span>}
        confirmLabel={verb}
        tone="danger"
        extra={
          <DontAskAgainCheckbox
            checked={action.dontAskAgain ?? false}
            onChange={(v) => onChange({ ...action, dontAskAgain: v })}
          />
        }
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
            min={MINUTE}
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
