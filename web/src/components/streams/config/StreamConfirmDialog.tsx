import { useState } from 'react'
import { Input, Int64Field, Select } from '@/components/ui'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import type { StreamPurgeRequest } from '@/types/management'
import { UINT64_MAX } from '@/utils/numbers'
import {
  EMPTY_PURGE_FORM,
  PURGE_MODE_OPTIONS,
  type PurgeFormState,
  type PurgeLimitMode,
  buildPurgeRequest,
  getPurgeFilterError,
  getPurgeFormError,
} from './purgeOptions'

export type StreamConfirmType = 'delete' | 'purge' | 'seal'

interface Props {
  type: StreamConfirmType
  streamName: string
  onCancel: () => void
  onConfirm: (purgeOptions?: StreamPurgeRequest) => Promise<void>
}

const MESSAGES: Record<StreamConfirmType, (name: string) => React.ReactNode> = {
  delete: (name) => (
    <span>
      This will permanently delete the stream <strong className="break-all">{name}</strong> and all its messages. This action cannot be undone.
    </span>
  ),
  purge: (name) => (
    <span>
      This will delete messages from the stream <strong className="break-all">{name}</strong>. The stream configuration will be preserved.
    </span>
  ),
  seal: (name) => (
    <span>
      This will seal the stream <strong className="break-all">{name}</strong>, making it read-only. This action cannot be undone.
    </span>
  ),
}

export function StreamConfirmDialog({ type, streamName, onCancel, onConfirm }: Props) {
  const [purgeForm, setPurgeForm] = useState<PurgeFormState>(EMPTY_PURGE_FORM)
  const verb = type.charAt(0).toUpperCase() + type.slice(1)
  const purgeError = type === 'purge' ? getPurgeFormError(purgeForm) : undefined
  const filterError = type === 'purge' ? getPurgeFilterError(purgeForm) : undefined

  return (
    <ConnectionConfirm
      isOpen
      title={`${verb} Stream`}
      description={MESSAGES[type](streamName)}
      confirmLabel={`${verb} stream`}
      requireTypedName={streamName}
      confirmDisabled={!!purgeError || !!filterError}
      extra={
        type === 'purge' ? (
          <PurgeOptionsFields value={purgeForm} onChange={setPurgeForm} error={purgeError} filterError={filterError} />
        ) : undefined
      }
      onCancel={onCancel}
      onConfirm={() => onConfirm(type === 'purge' ? buildPurgeRequest(purgeForm) : undefined)}
    />
  )
}

interface PurgeOptionsFieldsProps {
  value: PurgeFormState
  onChange: (next: PurgeFormState) => void
  error?: string
  filterError?: string
}

function PurgeOptionsFields({ value, onChange, error, filterError }: PurgeOptionsFieldsProps) {
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="purge-filter" className="block text-sm font-medium text-gray-700 mb-1">
          Subject filter
        </label>
        <Input
          id="purge-filter"
          value={value.filter}
          errorMessage={filterError}
          mono
          placeholder="orders.> (leave empty for every subject)"
          onChange={(e) => onChange({ ...value, filter: e.target.value })}
        />
      </div>

      <div>
        <label htmlFor="purge-mode" className="block text-sm font-medium text-gray-700 mb-1">
          Scope
        </label>
        <Select
          id="purge-mode"
          value={value.mode}
          options={PURGE_MODE_OPTIONS as { value: string; label: string }[]}
          onChange={(e) => onChange({ ...value, mode: e.target.value as PurgeLimitMode })}
        />
      </div>

      {value.mode === 'sequence' && (
        <div>
          <label htmlFor="purge-sequence" className="block text-sm font-medium text-gray-700 mb-1">
            Up to sequence (exclusive)
          </label>
          <Int64Field
            id="purge-sequence"
            optional
            min={1}
            max={UINT64_MAX}
            value={value.sequence}
            errorMessage={error}
            placeholder="1000"
            onChange={(sequence) => onChange({ ...value, sequence })}
          />
        </div>
      )}

      {value.mode === 'keep' && (
        <div>
          <label htmlFor="purge-keep" className="block text-sm font-medium text-gray-700 mb-1">
            Messages to keep
          </label>
          <Int64Field
            id="purge-keep"
            optional
            min={1}
            max={UINT64_MAX}
            value={value.keep}
            errorMessage={error}
            placeholder="10"
            onChange={(keep) => onChange({ ...value, keep })}
          />
        </div>
      )}
    </div>
  )
}
