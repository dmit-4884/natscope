import { useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import type { StreamCreateRequest } from '@/types/management'
import { useCreateStream } from '@/contexts/streams'
import { StreamFormFields } from '@/components/common/forms'
import { streamConfigSchema } from '@/components/common/forms/configSchemas'
import { useConnectionPaths } from '@/contexts/connection'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { CreateResourcePage } from '../common/CreateResourcePage'
import { buildStreamCreatePayload } from './config/streamFieldDefinitions'
import { createBlockedReason } from './config/streamConfigUtils'

const defaultStreamConfig: StreamCreateRequest = {
  name: '',
  subjects: [''],
  retention: 'limits',
  storage: 'file',
  discard: 'old',
  max_msgs: -1,
  max_bytes: -1,
  max_age: 0,
  num_replicas: 1,
}

export default function CreateStreamPage() {
  const paths = useConnectionPaths()
  const { connectionId } = useOutletContext<ConnectionOutletContext>()
  const navigate = useNavigate()
  const [formValue, setFormValue] = useState<StreamCreateRequest>(defaultStreamConfig)
  const [invalidFields, setInvalidFields] = useState<string[]>([])
  const createStream = useCreateStream(connectionId || undefined)

  const handleCreate = async () => {
    try {
      const result = await createStream.mutateAsync(buildStreamCreatePayload(formValue))
      return () => navigate(paths.stream(result.name))
    } catch {
      return undefined // toasted by the mutation hook; stay on the form
    }
  }

  return (
    <CreateResourcePage
      title="Create New Stream"
      idPrefix="stream-editor"
      initialValue={defaultStreamConfig}
      value={formValue}
      onChange={setFormValue}
      schema={streamConfigSchema}
      blockedReason={
        createBlockedReason(formValue) ??
        (invalidFields.length > 0 ? `Fix the value of ${invalidFields.join(', ')} first.` : undefined)
      }
      submitLabel="Create Stream"
      onCreate={handleCreate}
      onCancel={() => navigate(paths.streams)}
    >
      <StreamFormFields
        value={formValue}
        onChange={setFormValue}
        isEditMode={false}
        defaultExpanded={true}
        onInvalidFieldsChange={setInvalidFields}
      />
    </CreateResourcePage>
  )
}
