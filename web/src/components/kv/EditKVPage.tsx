import { useCallback, useMemo, useState } from 'react'
import { useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { isBucketNotFound } from '@/api/errors'
import type { KVBucketConfig, KVBucketInfo, KVBucketUpdate } from '@/types/management'
import { useKVBucket, useUpdateKVBucket } from '@/contexts/kv'
import { useConnectionPaths } from '@/contexts/connection'
import { Button, FieldErrors, fixFieldsFirst, QueryErrorState, SkeletonRows } from '@/components/ui'
import { changedSettings } from '@/api/configChanged'
import { useRebasedEdit } from '@/hooks/useRebasedEdit'
import ConfigDiffModal from '../common/ConfigDiffModal'
import { EditNotice } from '../common/EditNotice'
import { bucketNameError } from '../common/forms/bucketFields'
import { ConfigForm } from '../common/forms/ConfigForm'
import { fieldLabel, settingChanges } from '../common/forms/fields'
import { useRefusal } from '../common/forms/useRefusal'
import { PageFrame } from '../common/PageFrame'
import { ResourceNotFound } from '../common/ResourceNotFound'
import { useUnsavedChanges } from '../common/unsavedChanges'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { KV_FIELDS, KV_SECTIONS, kvBucketIssues } from './bucketFields'

/** What the info of a bucket tells about its settings, and so what can be edited. */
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

const { basic, limits, storage, metadata } = KV_SECTIONS
const EDITED_SECTIONS = { basic, limits, storage, metadata }

const NO_EDIT = { formBase: null, formDraft: null }

/** What the user confirms: exactly this goes to the server, along with the settings it was compared to. */
interface Review {
  before: KVBucketConfig
  changes: KVBucketUpdate
  expectedInfo: string
}

export default function EditKVPage() {
  const paths = useConnectionPaths()
  const { bucketName = '' } = useParams<{ bucketName: string }>()
  const navigate = useNavigate()
  const { connectionId, currentConnection } = useOutletContext<ConnectionOutletContext>()
  const { data: info, isLoading, error, refetch } = useKVBucket(connectionId, bucketNameError(bucketName) ? undefined : bucketName)
  const updateBucket = useUpdateKVBucket(connectionId)
  /** The edited settings and the ones the edit started from; their difference is what the user changed. */
  const [{ formBase, formDraft }, setEdit] = useState<{ formBase: KVBucketConfig | null; formDraft: KVBucketConfig | null }>(NO_EDIT)
  const [wrongFields, setWrongFields] = useState<string[]>([])
  const [review, setReview] = useState<Review | null>(null)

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
  const refusal = useRefusal(KV_FIELDS, formDraft)
  const changes = formBase && formDraft ? (settingChanges(KV_FIELDS, formBase, formDraft) as KVBucketUpdate) : {}
  const changed = Object.keys(changes).length > 0
  const release = useUnsavedChanges(changed || wrongFields.length > 0)

  if (bucketNameError(bucketName) || isBucketNotFound(error)) {
    return <ResourceNotFound noun="KV bucket" name={bucketName} deleted={!!info} back={{ to: paths.kvBuckets, label: 'Back to KV buckets' }} />
  }
  if (isLoading) return <SkeletonRows count={6} rowClassName="h-12" className="p-6" />
  if (!info || !original) return <QueryErrorState error={error} onRetry={() => refetch()} />

  const value = formDraft ?? original
  const issues = kvBucketIssues(value, original)
  const blocked = fixFieldsFirst(wrongFields)
  const back = () => navigate(paths.kvBucket(bucketName))

  const save = async ({ changes, expectedInfo }: Review) => {
    try {
      await updateBucket.mutateAsync({ bucket: bucketName, changes, expectedInfo })
      setReview(null)
      release()
      back()
    } catch (error) {
      // The toast says so; the form shows the new values, or the refusal, next to the edit.
      if (changedSettings(error) || refusal.report(error)) setReview(null)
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
          <Button
            onClick={() => setReview({ before: original, changes, expectedInfo: info.raw_json })}
            disabled={!!blocked || issues.length > 0 || !changed || updateBucket.isPending}
          >
            Save changes
          </Button>
        </div>
      }
    >
      <div className="max-w-4xl space-y-4">
        <EditNotice edit={edit} noun="bucket" hasChanges={changed} labelOf={(field) => fieldLabel(KV_FIELDS, field)} />
        <FieldErrors onChange={setWrongFields}>
          <ConfigForm
            fields={KV_FIELDS}
            sections={EDITED_SECTIONS}
            value={value}
            onChange={(draft) => setEdit({ formBase: formBase ?? original, formDraft: draft })}
            stored={original}
            issues={[...issues, ...refusal.atField]}
            open={['basic', 'limits', 'storage']}
            refused={refusal.field}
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
          newConfig={{ ...review.before, ...review.changes }}
          isLoading={updateBucket.isPending}
        />
      )}
    </PageFrame>
  )
}
