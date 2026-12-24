import { useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { useConnectionPaths } from '@/contexts/connection'
import { useCreateObjectBucket } from '@/contexts/objects'
import type { ObjectBucketConfig } from '@/types/management'
import { ConfigForm } from '../common/forms/ConfigForm'
import { fieldLabel, onlySet } from '../common/forms/fields'
import { useRefusal } from '../common/forms/useRefusal'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { CreateResourcePage } from '../common/CreateResourcePage'
import { OBJECT_FIELDS, OBJECT_SECTIONS, objectBucketIssues, objectBucketSchema } from './bucketFields'

const NEW_BUCKET: ObjectBucketConfig = { bucket: '', storage: 'file', num_replicas: 1 }

export default function CreateObjectBucketPage() {
  const paths = useConnectionPaths()
  const { connectionId } = useOutletContext<ConnectionOutletContext>()
  const navigate = useNavigate()
  const [config, setConfig] = useState(NEW_BUCKET)
  const createBucket = useCreateObjectBucket(connectionId)
  const refusal = useRefusal(OBJECT_FIELDS, config)
  const issues = objectBucketIssues(config)
  const [issue] = issues

  const create = async () => {
    try {
      const created = await createBucket.mutateAsync(onlySet(OBJECT_FIELDS, { ...config, bucket: config.bucket.trim() }))
      return () => navigate(paths.objectBucket(created.bucket))
    } catch (error) {
      refusal.report(error) // toasted by the mutation hook too
      return undefined
    }
  }

  return (
    <CreateResourcePage
      title="Create New Object Store"
      idPrefix="object-editor"
      initialValue={NEW_BUCKET}
      value={config}
      onChange={setConfig}
      schema={objectBucketSchema}
      blockedReason={issue && (issue.missing ? issue.message : `${fieldLabel(OBJECT_FIELDS, issue.field)}: ${issue.message}`)}
      submitLabel="Create Object Store"
      onCreate={create}
      onCancel={() => navigate(paths.objectBuckets)}
    >
      <ConfigForm
        fields={OBJECT_FIELDS}
        sections={OBJECT_SECTIONS}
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
