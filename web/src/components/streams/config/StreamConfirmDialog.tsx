import { useState } from 'react'
import { getErrorMessage } from '@/api/errors'
import { usePurgeCount, useStreamRelations } from '@/contexts/streams'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { Input, Int64Field, Select } from '@/components/ui'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import type { StreamPurgeRequest } from '@/types/management'
import type { StreamInfo } from '@/types/nats'
import { formatBytes, formatCount } from '@/utils/formatters'
import { UINT64_MAX } from '@/utils/numbers'
import { plural } from '@/utils/plural'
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
  connectionId: string
  stream: Pick<StreamInfo, 'name' | 'state' | 'consumer_count'>
  onCancel: () => void
  onConfirm: (purgeOptions?: StreamPurgeRequest) => Promise<void>
}

const FILTER_PAUSE_MS = 300
const messagesText = (count: number) => plural(count, 'message', undefined, formatCount)

export function StreamConfirmDialog({ type, connectionId, stream, onCancel, onConfirm }: Props) {
  const [purgeForm, setPurgeForm] = useState<PurgeFormState>(EMPTY_PURGE_FORM)
  const verb = type.charAt(0).toUpperCase() + type.slice(1)
  const purgeError = type === 'purge' ? getPurgeFormError(purgeForm) : undefined
  const filterError = type === 'purge' ? getPurgeFilterError(purgeForm) : undefined

  return (
    <ConnectionConfirm
      isOpen
      title={`${verb} Stream`}
      description={
        type === 'delete' ? (
          <DeleteText connectionId={connectionId} stream={stream} />
        ) : type === 'purge' ? (
          <PurgeText connectionId={connectionId} streamName={stream.name} form={purgeForm} isComplete={!purgeError && !filterError} />
        ) : (
          <SealText stream={stream} />
        )
      }
      confirmLabel={`${verb} stream`}
      requireTypedName={stream.name}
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

const Name = ({ children }: { children: string }) => <strong className="break-all">{children}</strong>

function DeleteText({ connectionId, stream }: Pick<Props, 'connectionId' | 'stream'>) {
  const relations = useStreamRelations(connectionId)
  const readers = [...new Set((relations.data?.edges ?? []).filter((edge) => edge.from === stream.name && edge.kind !== 'republish').map((edge) => edge.to))]
  return (
    <div className="space-y-2">
      <p>
        This deletes the stream <Name>{stream.name}</Name>
        {stream.state && (
          <>
            {' '}with <strong>{messagesText(stream.state.messages)}</strong> ({formatBytes(stream.state.bytes)}) and{' '}
            <strong>{plural(stream.consumer_count, 'consumer', undefined, formatCount)}</strong>
          </>
        )}
        . This cannot be undone.
      </p>
      {readers.length > 0 && (
        <p>
          <Name>{readers.join(', ')}</Name> {readers.length > 1 ? 'copy' : 'copies'} messages from it and will get no more.
        </p>
      )}
      {relations.isError && <p>Whether other streams copy messages from it is unknown: {getErrorMessage(relations.error)}</p>}
    </div>
  )
}

function SealText({ stream }: Pick<Props, 'stream'>) {
  return (
    <p>
      This seals the stream <Name>{stream.name}</Name> for good. {stream.state ? `Its ${messagesText(stream.state.messages)} stay` : 'Its messages stay'}, and
      nothing can be added, deleted or purged any more. Only the whole stream can still be deleted.
    </p>
  )
}

function PurgeText({ connectionId, streamName, form, isComplete }: { connectionId: string; streamName: string; form: PurgeFormState; isComplete: boolean }) {
  const settled = useDebouncedValue(form, FILTER_PAUSE_MS)
  const isSettled = settled === form
  const count = usePurgeCount(connectionId, streamName, isComplete && isSettled ? (buildPurgeRequest(form) ?? {}) : null)
  const isWhole = !form.filter.trim() && form.mode === 'all'
  const from = <> from the stream <Name>{streamName}</Name></>
  return (
    <p data-testid="purge-count" aria-live="polite">
      {!isComplete ? (
        <>This deletes messages{from}.</>
      ) : count.isError ? (
        <>This deletes messages{from}. How many is unknown: {getErrorMessage(count.error)}</>
      ) : count.data === undefined ? (
        <>Counting the messages this deletes{from}...</>
      ) : count.data === 0 ? (
        <>Nothing matches: no message would be deleted{from}.</>
      ) : (
        <>This deletes <strong>{isWhole ? 'all ' : ''}{messagesText(count.data)}</strong>{from}.</>
      )}{' '}
      The configuration and the consumers stay. Deleted messages cannot be restored.
    </p>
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
