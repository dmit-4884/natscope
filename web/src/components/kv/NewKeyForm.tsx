import { Link } from 'react-router-dom'
import { Button, Input, SubmitButton } from '@/components/ui'
import { useConnectionPaths } from '@/contexts/connection'
import { useSaveKVKey } from '@/contexts/kv'
import type { KVBucketInfo } from '@/types/management'
import { parseTtl } from '@/utils/duration'
import { formatNsDuration } from '@/utils/formatters'
import { MappingLookupNotice } from '../common/MappingLookupNotice'
import { storedValue, type NewKey } from './keyDraft'
import { keyNameError } from './keyName'
import { keyTtlRaisedTo } from './keyTtl'
import { useKVProtoTarget } from './useKVProtoTarget'

interface NewKeyFormProps {
  connectionId: string
  bucket: string
  info: KVBucketInfo | undefined
  value: NewKey
  onChange: (value: NewKey) => void
  onCancel: () => void
  /** Called with what was created, while the form may hold something newer. */
  onCreated: (created: NewKey, revision: number) => void
}

const LABEL = 'block text-sm font-medium text-gray-700 mb-1'

export function NewKeyForm({ connectionId, bucket, info, value, onChange, onCancel, onCreated }: NewKeyFormProps) {
  const paths = useConnectionPaths()
  const save = useSaveKVKey(connectionId, bucket)
  const name = value.name.trim()
  const { target, lookup, lookupError, retryLookup } = useKVProtoTarget(bucket, name)
  const nameError = keyNameError(name)
  const allowsTtl = !!info?.limit_marker_ttl
  const ttl = parseTtl(allowsTtl ? value.ttl : '')
  const raisedTo = keyTtlRaisedTo(ttl.value, info?.limit_marker_ttl, info?.history ?? 1)
  const blocked = !name || !!nameError || !!ttl.error || lookup !== 'ready'

  const create = async () => {
    if (blocked) return
    try {
      const { revision } = await save.mutateAsync({ key: name, value: storedValue(target, value.value), ttl: ttl.value, createOnly: true })
      onCreated({ ...value, name }, revision)
    } catch {
      /* toasted by useSaveKVKey */
    }
  }

  return (
    <>
      <div className="p-4 border-b bg-surface-secondary">
        <h2 className="font-semibold text-content-primary">Create New Key</h2>
        <p className="text-sm text-content-tertiary mt-1">Add a new key to bucket "{bucket}"</p>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-4">
        {lookup === 'failed' && <MappingLookupNotice error={lookupError} onRetry={() => void retryLookup()} />}
        <div>
          <label htmlFor="kv-new-key-name" className={LABEL}>Key Name</label>
          <Input
            id="kv-new-key-name"
            value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
            placeholder="my.key.name"
            errorMessage={nameError ?? undefined}
          />
          {target && (
            <p className="mt-1 text-xs text-content-tertiary" data-testid="kv-new-proto">
              Stored as Protobuf <span className="font-mono">{target.messageType}</span> (mapping{' '}
              <span className="font-mono">{target.pattern}</span>)
            </p>
          )}
        </div>

        {allowsTtl ? (
          <div>
            <label htmlFor="kv-new-key-ttl" className={LABEL}>TTL</label>
            <Input
              id="kv-new-key-ttl"
              value={value.ttl}
              onChange={(e) => onChange({ ...value, ttl: e.target.value })}
              placeholder="e.g. 30s, 5m or 1h; empty keeps the key"
              errorMessage={ttl.error}
            />
            {raisedTo !== undefined && (
              <p className="mt-1 text-xs text-status-warning-text">
                This bucket&apos;s marker TTL is {formatNsDuration(raisedTo)}; NATS raises shorter key TTLs to it.
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-content-tertiary">
            To give keys a TTL, set a key TTL marker in the{' '}
            <Link to={paths.editKVBucket(bucket)} className="text-accent hover:text-accent-text">
              bucket settings
            </Link>
            .
          </p>
        )}

        <div className="flex-1 flex flex-col">
          <label htmlFor="kv-new-key-value" className={LABEL}>Value</label>
          <textarea
            id="kv-new-key-value"
            value={value.value}
            onChange={(e) => onChange({ ...value, value: e.target.value })}
            className="flex-1 w-full p-3 font-mono text-sm border border-border-field rounded resize-none focus:outline-none focus:ring-2 focus:ring-border-focus"
            placeholder={target ? `JSON for ${target.messageType}` : 'Enter value (text or JSON)'}
            spellCheck={false}
          />
        </div>
      </div>

      <div className="flex justify-end gap-2 p-3 border-t bg-surface-secondary">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <SubmitButton onSubmit={create} disabled={blocked}>
          Create Key
        </SubmitButton>
      </div>
    </>
  )
}
