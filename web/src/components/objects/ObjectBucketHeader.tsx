import { useState } from 'react'
import { ConnectionConfirm } from '@/components/connections/ConnectionConfirm'
import { Badge, OverflowMenu, type DestructiveConfirmProps } from '@/components/ui'
import { useDeleteObjectBucket, useSealObjectBucket } from '@/contexts/objects'
import type { ObjectBucketInfo } from '@/types/management'
import { formatBytes, formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'

interface ObjectBucketHeaderProps {
  connectionId: string
  connectionName: string
  bucket: string
  /** Undefined while the state of the bucket is unknown. */
  info: ObjectBucketInfo | undefined
  readOnly: boolean
  onDeleted: () => void
}

function contentOf({ objects, size }: ObjectBucketInfo, separator: string): string {
  return [...(objects == null ? [] : [plural(objects, 'object', undefined, formatCount)]), formatBytes(size)].join(separator)
}

export function ObjectBucketHeader({ connectionId, connectionName, bucket, info, readOnly, onDeleted }: ObjectBucketHeaderProps) {
  const [asks, setAsks] = useState<'seal' | 'delete' | null>(null)
  const remove = useDeleteObjectBucket(connectionId)
  const seal = useSealObjectBucket(connectionId)

  const run = async () => {
    try {
      await (asks === 'seal' ? seal : remove).mutateAsync(bucket)
      if (asks === 'delete') onDeleted()
    } catch {
      /* toasted by the mutation hooks */
    }
    setAsks(null)
  }

  const name = <strong className="break-all">{bucket}</strong>
  const wording: Pick<DestructiveConfirmProps, 'title' | 'description' | 'confirmLabel' | 'tone'> =
    asks === 'seal'
      ? {
          title: 'Seal Object Store',
          description: <span>This will seal the object store {name}, making it read-only. This action cannot be undone.</span>,
          confirmLabel: 'Seal Object Store',
          tone: 'warning',
        }
      : {
          title: 'Delete Object Store',
          description: (
            <span>
              This will permanently delete the object store {name} and all its objects.
              {info && ` It holds ${contentOf(info, ', ')}.`} This action cannot be undone.
            </span>
          ),
          confirmLabel: 'Delete Object Store',
        }

  return (
    <div className="px-4 py-3 border-b bg-surface-secondary">
      <div className="flex items-center justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="min-w-0 truncate font-semibold text-content-primary" title={bucket}>{bucket}</h1>
            {info?.sealed && (
              <Badge variant="warning" size="sm">Sealed</Badge>
            )}
          </div>
          <p className="text-sm text-content-tertiary mt-0.5">
            {connectionName}
            {info && <span className="ml-2">| {contentOf(info, ' | ')}</span>}
          </p>
        </div>
        {!readOnly && (
          <OverflowMenu
            label="Bucket actions"
            items={[
              ...(info && !info.sealed ? [{ label: 'Seal bucket…', onSelect: () => setAsks('seal') }] : []),
              { label: 'Delete bucket…', destructive: true, onSelect: () => setAsks('delete') },
            ]}
          />
        )}
      </div>
      {asks && <ConnectionConfirm isOpen {...wording} requireTypedName={bucket} onCancel={() => setAsks(null)} onConfirm={run} />}
    </div>
  )
}
