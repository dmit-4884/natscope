import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import { OverflowMenu } from '@/components/ui'
import { useConnectionPaths } from '@/contexts/connection'
import { useDeleteKVBucket, usePurgeKVBucket } from '@/contexts/kv'
import type { KVBucketInfo } from '@/types/management'
import { formatBytes, formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'

interface BucketHeaderProps {
  connectionId: string
  connectionName: string
  bucket: string
  /** Undefined while the state of the bucket is unknown. */
  info: KVBucketInfo | undefined
  readOnly: boolean
  onCleared: () => void
  onDeleted: () => void
}

export function BucketHeader({ connectionId, connectionName, bucket, info, readOnly, onCleared, onDeleted }: BucketHeaderProps) {
  const paths = useConnectionPaths()
  const navigate = useNavigate()
  const [asks, setAsks] = useState<'clear' | 'delete' | null>(null)
  const remove = useDeleteKVBucket(connectionId)
  const clear = usePurgeKVBucket(connectionId)

  const name = <strong className="break-all">{bucket}</strong>
  const held = info && (
    <>
      {' '}
      It holds <strong>{plural(info.values, 'revision', undefined, formatCount)}</strong> ({formatBytes(info.bytes)}).
    </>
  )
  const isClear = asks === 'clear'
  const run = async () => {
    try {
      await (isClear ? clear : remove).mutateAsync(bucket)
      if (isClear) onCleared()
      else onDeleted()
    } catch {
      /* toasted by the mutation hooks */
    }
    setAsks(null)
  }

  return (
    <div className="px-4 py-3 border-b bg-surface-secondary">
      <div className="flex items-center justify-between">
        <div className="min-w-0">
          <h1 className="truncate font-semibold text-content-primary" title={bucket}>{bucket}</h1>
          <p className="text-sm text-content-tertiary mt-0.5">
            {connectionName}
            {info && (
              <span className="ml-2">
                | {plural(info.values, 'revision', undefined, formatCount)} | {formatBytes(info.bytes)}
              </span>
            )}
          </p>
        </div>
        {!readOnly && (
          <OverflowMenu
            label="Bucket actions"
            items={[
              ...(info?.mirror_of
                ? []
                : [
                    { label: 'Edit bucket…', onSelect: () => navigate(paths.editKVBucket(bucket)) },
                    { label: 'Clear bucket…', destructive: true, onSelect: () => setAsks('clear') },
                  ]),
              { label: 'Delete bucket…', destructive: true, onSelect: () => setAsks('delete') },
            ]}
          />
        )}
      </div>

      {asks && (
        <ConnectionConfirm
          isOpen
          title={isClear ? 'Clear KV Store' : 'Delete KV Store'}
          description={
            isClear ? (
              <span>
                This removes every key and every revision of the KV store {name} at once and keeps the bucket. Apps watching the
                bucket are not told: no delete markers are left, so the values they cached stay until they reload.{held} This action
                cannot be undone.
              </span>
            ) : (
              <span>
                This will permanently delete the KV store {name} and all its keys.{held} This action cannot be undone.
              </span>
            )
          }
          confirmLabel={isClear ? 'Clear KV Store' : 'Delete KV Store'}
          requireTypedName={bucket}
          onCancel={() => setAsks(null)}
          onConfirm={run}
        />
      )}
    </div>
  )
}
