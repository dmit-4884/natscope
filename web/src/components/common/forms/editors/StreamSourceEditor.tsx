import { useId } from 'react'
import { Input, Int64Field, Button } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import type { StreamSource } from '@/types/nats'
import { UINT64_MAX } from '@/utils/numbers'

interface Props {
  value: StreamSource | undefined
  onChange: (next: StreamSource) => void
  /** Hides the "remove" button when used inside an array editor that owns deletion. */
  hideRemove?: boolean
  onRemove?: () => void
}

// StreamSourceEditor edits a single Mirror or Sources entry. An entry without a name stays in the form while the user
// fills it and is left out on save; external/transforms are JSON-only (rare, omitted here).
export function StreamSourceEditor({ value, onChange, hideRemove, onRemove }: Props) {
  const startSeqId = useId()
  const v = value ?? { name: '', opt_start_seq: 0, filter_subject: '' }

  const update = (patch: Partial<StreamSource>) => onChange({ ...v, ...patch })
  const unnamed = !v.name.trim() && !!(v.filter_subject || v.opt_start_seq)

  return (
    <div className="space-y-3 p-3 border rounded-md bg-surface-primary" data-row>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Source stream name</label>
          <Input
            aria-label="Source stream name"
            value={v.name}
            onChange={(e) => update({ name: e.target.value })}
            placeholder="ORDERS"
          />
        </div>
        <div>
          <label htmlFor={startSeqId} className="block text-sm font-medium text-gray-700 mb-1">Start sequence</label>
          <Int64Field
            id={startSeqId}
            min={0}
            max={UINT64_MAX}
            value={v.opt_start_seq ?? 0}
            fallback={0}
            onChange={(n) => update({ opt_start_seq: n })}
          />
        </div>
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Filter subject</label>
        <Input
          aria-label="Filter subject"
          value={v.filter_subject ?? ''}
          onChange={(e) => update({ filter_subject: e.target.value })}
          placeholder="orders.created"
        />
        <p className="text-xs text-content-tertiary mt-1">
          Optional filter on the source stream (advanced fields like external/transforms
          are JSON-only).
        </p>
      </div>
      {unnamed && (
        <p className="text-xs text-status-warning-text">Enter the source stream name; an entry without one is not saved.</p>
      )}
      {!hideRemove && onRemove && (
        <div className="flex justify-end">
          <Tooltip content="Remove">
            <Button variant="ghost" size="sm" onClick={onRemove}>
              Remove
            </Button>
          </Tooltip>
        </div>
      )}
    </div>
  )
}
