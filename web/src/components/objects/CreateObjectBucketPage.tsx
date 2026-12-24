import { useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { useCreateObjectBucket } from '@/contexts/objects'
import { objectBucketSchema } from '@/components/common/forms/configSchemas'
import { ObjectBucketFormFields } from '@/components/management/objects/ObjectBucketFormFields'
import type { ObjectBucketConfig } from '@/types/management'
import { useConnectionPaths } from '@/contexts/connection'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { CreateResourcePage } from '../common/CreateResourcePage'

const defaultBucketConfig: ObjectBucketConfig = {
  bucket: '',
  storage: 'file',
  num_replicas: 1,
}

export default function CreateObjectBucketPage() {
  const paths = useConnectionPaths()
  const { connectionId } = useOutletContext<ConnectionOutletContext>()
  const navigate = useNavigate()
  const [formValue, setFormValue] = useState<ObjectBucketConfig>(defaultBucketConfig)
  const createBucket = useCreateObjectBucket(connectionId)

  const handleCreate = async () => {
    try {
      const result = await createBucket.mutateAsync(formValue)
      return () => navigate(paths.objectBucket(result.bucket))
    } catch {
      return undefined // toasted by useCreateObjectBucket; stay on the form
    }
  }

  return (
    <CreateResourcePage
      title="Create New Object Store"
      idPrefix="object-editor"
      initialValue={defaultBucketConfig}
      value={formValue}
      onChange={setFormValue}
      schema={objectBucketSchema}
      blockedReason={formValue.bucket ? undefined : 'Enter a bucket name.'}
      submitLabel="Create Object Store"
      onCreate={handleCreate}
      onCancel={() => navigate(paths.objectBuckets)}
    >
      <ObjectBucketFormFields value={formValue} onChange={setFormValue} isEditMode={false} />
    </CreateResourcePage>
  )
}
