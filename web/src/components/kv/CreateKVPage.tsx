import { useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import type { KVBucketConfig } from '@/types/management'
import { useServerCapabilities, useConnectionPaths } from '@/contexts/connection'
import { useCreateKVBucket } from '@/contexts/kv'
import { kvBucketSchema } from '@/components/common/forms/configSchemas'
import { KVBucketFormFields } from '@/components/management/kv/KVBucketFormFields'
import { kvHistoryError } from '@/components/management/kv/kvHistory'
import { kvMarkerTtlError } from '@/components/management/kv/kvMarkerTtl'
import { isMirrorConfigured, namedSources } from '../streams/config/streamConfigUtils'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { CreateResourcePage } from '../common/CreateResourcePage'

const defaultBucketConfig: KVBucketConfig = {
  bucket: '',
  history: 1,
  storage: 'file',
  num_replicas: 1,
}

function createBlockedReason({ bucket, history, limit_marker_ttl }: KVBucketConfig): string | undefined {
  if (!bucket) return 'Enter a bucket name.'
  const markerError = kvMarkerTtlError(limit_marker_ttl, false)
  return kvHistoryError(history) ?? (markerError && `Key TTL marker: ${markerError}`)
}

export default function CreateKVPage() {
  const paths = useConnectionPaths()
  const { connectionId } = useOutletContext<ConnectionOutletContext>()
  const navigate = useNavigate()
  const [formValue, setFormValue] = useState<KVBucketConfig>(defaultBucketConfig)
  const createBucket = useCreateKVBucket(connectionId || undefined)
  const { unsupportedReason } = useServerCapabilities(connectionId)

  const handleCreate = async () => {
    try {
      await createBucket.mutateAsync({
        ...formValue,
        mirror: isMirrorConfigured(formValue) ? formValue.mirror : undefined,
        sources: namedSources(formValue.sources),
      })
      return () => navigate(paths.kvBucket(formValue.bucket))
    } catch {
      return undefined // toasted by useCreateKVBucket; stay on the form
    }
  }

  return (
    <CreateResourcePage
      title="Create New KV Store"
      idPrefix="kv-editor"
      initialValue={defaultBucketConfig}
      value={formValue}
      onChange={setFormValue}
      schema={kvBucketSchema}
      blockedReason={createBlockedReason(formValue)}
      submitLabel="Create KV Store"
      onCreate={handleCreate}
      onCancel={() => navigate(paths.kvBuckets)}
    >
      <KVBucketFormFields
        value={formValue}
        onChange={setFormValue}
        isEditMode={false}
        keyTtlUnsupportedReason={unsupportedReason('messageTtl')}
      />
    </CreateResourcePage>
  )
}
