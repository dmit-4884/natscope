import { useCallback, useMemo, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import type { KVBucketConfig, KVBucketInfo, KVBucketUpdate } from '@/types/management'
import { useKVBuckets, useUpdateKVBucket } from '@/contexts/kv'
import { useServerCapabilities, useConnectionPaths } from '@/contexts/connection'
import { Button, EmptyState, FieldErrors, fixFieldsFirst, QueryErrorState, SkeletonRows } from '@/components/ui'
import { KVBucketFormFields } from '@/components/management/kv/KVBucketFormFields'
import { kvMarkerTtlError } from '@/components/management/kv/kvMarkerTtl'
import { changedSettings } from '@/api/configChanged'
import { useRebasedEdit } from '@/hooks/useRebasedEdit'
import { changedFields } from '@/utils/changedFields'
import ConfigDiffModal from '../common/ConfigDiffModal'
import { EditNotice } from '../common/EditNotice'
import { PageFrame } from '../common/PageFrame'
import { useUnsavedChanges } from '../common/unsavedChanges'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'

function toForm(info: KVBucketInfo): KVBucketConfig {
  return {
    bucket: info.bucket,
    description: info.description,
    history: info.history,
    ttl: info.ttl,
    max_value_size: info.max_value_size,
    max_bytes: info.max_bytes,
    storage: info.storage === 'memory' ? 'memory' : 'file',
    num_replicas: info.num_replicas,
    compression: info.is_compressed ?? false,
    limit_marker_ttl: info.limit_marker_ttl,
    metadata: info.metadata,
  }
}

function toSettings(form: KVBucketConfig): KVBucketUpdate {
  return {
    description: form.description ?? '',
    history: form.history ?? 1,
    ttl: form.ttl ?? 0,
    max_value_size: form.max_value_size ?? -1,
    max_bytes: form.max_bytes ?? -1,
    num_replicas: form.num_replicas ?? 1,
    compression: form.compression ?? false,
    limit_marker_ttl: form.limit_marker_ttl ?? 0,
    metadata: form.metadata ?? {},
  }
}

const FIELD_LABELS: Record<string, string> = {
  description: 'Description',
  history: 'History',
  ttl: 'TTL',
  max_value_size: 'Max Value Size',
  max_bytes: 'Max Bytes',
  num_replicas: 'Replicas',
  compression: 'Compression',
  limit_marker_ttl: 'Key TTL marker',
  metadata: 'Metadata',
}

const NO_EDIT = { formBase: null, formDraft: null }

/** What the user confirms: exactly this goes to the server, along with the settings it was compared to. */
interface Review {
  before: KVBucketUpdate
  after: KVBucketUpdate
  changes: Partial<KVBucketUpdate>
  expectedInfo: string
}

export default function EditKVPage() {
  const paths = useConnectionPaths()
  const { bucketName } = useParams<{ bucketName: string }>()
  const navigate = useNavigate()
  const { connectionId, currentConnection } = useOutletContext<ConnectionOutletContext>()
  const { data: buckets, isLoading, error, refetch } = useKVBuckets(connectionId)
  const updateBucket = useUpdateKVBucket(connectionId)
  const { unsupportedReason } = useServerCapabilities(connectionId)
  /** The edited settings and the ones the edit started from; their difference is what the user changed. */
  const [{ formBase, formDraft }, setEdit] = useState<{ formBase: KVBucketConfig | null; formDraft: KVBucketConfig | null }>(NO_EDIT)
  const [wrongFields, setWrongFields] = useState<string[]>([])
  const [review, setReview] = useState<Review | null>(null)

  const info = buckets?.find((b) => b.bucket === bucketName)
  const original = useMemo(() => info && toForm(info), [info])
  const onRebase = useCallback((next: { formBase: KVBucketConfig; formDraft: KVBucketConfig }) => setEdit(next), [])
  const edit = useRebasedEdit({
    isEditing: true,
    formBase,
    formDraft,
    current: original ?? null,
    editedAt: null,
    onChange: onRebase,
    isTextBroken: wrongFields.length > 0,
  })
  const changes = formBase && formDraft ? changedFields(toSettings(formBase), toSettings(formDraft)) : {}
  const changed = Object.keys(changes).length > 0
  const release = useUnsavedChanges(changed || wrongFields.length > 0)

  if (isLoading) return <SkeletonRows count={6} rowClassName="h-12" className="p-6" />
  if (error && !buckets) return <QueryErrorState error={error} onRetry={() => refetch()} />
  if (!info || !original || !bucketName) {
    return (
      <EmptyState
        title="Bucket not found"
        description={`There is no KV bucket "${bucketName ?? ''}" on this connection.`}
        action={<Link to={paths.kvBuckets} className="text-sm text-accent hover:text-accent-text">All KV buckets</Link>}
      />
    )
  }

  const value = formDraft ?? original
  const keyTtlLocked = !!info.limit_marker_ttl
  const blocked = fixFieldsFirst(wrongFields)
  const back = () => navigate(paths.kvBucket(bucketName))

  const startReview = () => {
    const before = toSettings(original)
    setReview({ before, after: { ...before, ...changes }, changes, expectedInfo: info.raw_json })
  }

  const save = async ({ changes, expectedInfo }: Review) => {
    try {
      await updateBucket.mutateAsync({ bucket: bucketName, changes, expectedInfo })
      setReview(null)
      release()
      back()
    } catch (error) {
      // The toast says so; the form shows the new values next to the edit.
      if (changedSettings(error)) setReview(null)
    }
  }

  return (
    <PageFrame
      className="bg-surface-primary"
      header={
        <div className="px-4 pt-4 pb-3 border-b bg-surface-secondary">
          <h1 className="font-semibold text-content-primary">Edit KV Store {bucketName}</h1>
          <p className="text-sm text-content-tertiary mt-0.5">
            {currentConnection?.name || currentConnection?.urls[0] || 'Unknown connection'}
          </p>
        </div>
      }
      bodyProps={{ className: 'p-6 short:p-4' }}
      footer={
        <div className="flex items-center justify-end gap-3">
          {blocked && <p className="mr-auto min-w-0 text-sm text-content-secondary">{blocked}</p>}
          <Button variant="secondary" onClick={back}>
            Cancel
          </Button>
          <Button onClick={startReview} disabled={!!blocked || !!kvMarkerTtlError(value.limit_marker_ttl, keyTtlLocked) || !changed || updateBucket.isPending}>
            Save changes
          </Button>
        </div>
      }
    >
      <div className="max-w-4xl space-y-4">
        <EditNotice edit={edit} noun="bucket" hasChanges={changed} labelOf={(field) => FIELD_LABELS[field] ?? field} />
        <FieldErrors onChange={setWrongFields}>
          <KVBucketFormFields
            value={value}
            onChange={(draft) => setEdit({ formBase: formBase ?? original, formDraft: draft })}
            isEditMode
            keyTtlLocked={keyTtlLocked}
            keyTtlUnsupportedReason={unsupportedReason('messageTtl')}
          />
        </FieldErrors>
      </div>

      {review && (
        <ConfigDiffModal
          isOpen
          onClose={() => setReview(null)}
          onConfirm={() => save(review)}
          title="Confirm KV Store Changes"
          description={`Review the changes to the KV store "${bucketName}" before applying them.`}
          originalConfig={review.before}
          newConfig={review.after}
          isLoading={updateBucket.isPending}
        />
      )}
    </PageFrame>
  )
}
