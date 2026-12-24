import { useState } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { useCreateStream } from '@/contexts/streams'
import { StreamFormFields } from '@/components/common/forms'
import { fieldLabel } from '@/components/common/forms/fields'
import { useConnectionPaths } from '@/contexts/connection'
import { Alert } from '@/components/ui'
import { useRefusal } from '@/components/common/forms/useRefusal'
import type { StreamConfig } from '@/types/nats'
import { CreateResourcePage } from '../common/CreateResourcePage'
import type { ConnectionOutletContext } from '../common/ConnectedLayout'
import { STREAM_FIELDS, streamConfigSchema } from './config/streamFields'
import { cleanStream, streamIssues } from './config/streamRules'

const defaultStreamConfig: StreamConfig = {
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
  const [formValue, setFormValue] = useState<StreamConfig>(defaultStreamConfig)
  const createStream = useCreateStream(connectionId || undefined)
  const refusal = useRefusal(STREAM_FIELDS, formValue)
  const issues = streamIssues(formValue, null)
  const [issue] = issues
  const refused = refusal.message && <Alert variant="error" title="NATS refused the stream" className="mb-4">{refusal.message}</Alert>

  const handleCreate = async () => {
    try {
      const result = await createStream.mutateAsync(cleanStream(formValue))
      return () => navigate(paths.stream(result.name))
    } catch (error) {
      refusal.report(error) // toasted by the mutation hook too
      return undefined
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
      blockedReason={issue && (issue.missing ? issue.message : `${fieldLabel(STREAM_FIELDS, issue.field)}: ${issue.message}`)}
      jsonNotice={refused}
      submitLabel="Create Stream"
      onCreate={handleCreate}
      onCancel={() => navigate(paths.streams)}
    >
      {!refusal.field && refused}
      <StreamFormFields
        value={formValue}
        onChange={setFormValue}
        stored={null}
        issues={[...issues, ...refusal.atField]}
        refused={refusal.field}
      />
    </CreateResourcePage>
  )
}
