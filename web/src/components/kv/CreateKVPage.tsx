import { useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import type { KVBucketConfig } from '@/types/management'
import { useConnectionPaths } from '@/contexts/connection'
import { useCreateKVBucket } from '@/contexts/kv'
import { ConfigForm } from '../common/forms/ConfigForm'
import { fieldLabel, onlySet } from '../common/forms/fields'
import { useRefusal } from '../common/forms/useRefusal'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { CreateResourcePage } from '../common/CreateResourcePage'
import { isMirrorConfigured, namedSources } from '../streams/config/streamConfigUtils'
import { KV_FIELDS, KV_SECTIONS, kvBucketIssues, kvBucketSchema } from './bucketFields'

const NEW_BUCKET: KVBucketConfig = { bucket: '', history: 1, storage: 'file', num_replicas: 1 }

export default function CreateKVPage() {
  const paths = useConnectionPaths()
  const { connectionId } = useOutletContext<ConnectionOutletContext>()
  const navigate = useNavigate()
  const [config, setConfig] = useState(NEW_BUCKET)
  const createBucket = useCreateKVBucket(connectionId)
  const refusal = useRefusal(KV_FIELDS, config)
  const issues = kvBucketIssues(config, null)
  const [issue] = issues

  const create = async () => {
    try {
      const created = await createBucket.mutateAsync(
        onlySet(KV_FIELDS, {
          ...config,
          bucket: config.bucket.trim(),
          mirror: isMirrorConfigured(config) ? config.mirror : undefined,
          sources: namedSources(config.sources),
        }),
      )
      return () => navigate(paths.kvBucket(created.bucket))
    } catch (error) {
      refusal.report(error) // toasted by the mutation hook too
      return undefined
    }
  }

  return (
    <CreateResourcePage
      title="Create New KV Store"
      idPrefix="kv-editor"
      initialValue={NEW_BUCKET}
      value={config}
      onChange={setConfig}
      schema={kvBucketSchema}
      blockedReason={issue && (issue.missing ? issue.message : `${fieldLabel(KV_FIELDS, issue.field)}: ${issue.message}`)}
      submitLabel="Create KV Store"
      onCreate={create}
      onCancel={() => navigate(paths.kvBuckets)}
    >
      <ConfigForm
        fields={KV_FIELDS}
        sections={KV_SECTIONS}
        value={config}
        onChange={setConfig}
        stored={null}
        issues={[...issues, ...refusal.atField]}
        open={['basic']}
        refused={refusal.field}
      />
    </CreateResourcePage>
  )
}
