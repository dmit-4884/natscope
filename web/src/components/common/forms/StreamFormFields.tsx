import { STREAM_FIELDS, STREAM_SECTIONS } from '@/components/streams/config/streamFields'
import { isMirrorConfigured } from '@/components/streams/config/streamConfigUtils'
import type { StreamIssue } from '@/components/streams/config/streamRules'
import type { StreamConfig } from '@/types/nats'
import { ConfigForm } from './ConfigForm'

interface Props {
  value: StreamConfig
  onChange: (value: StreamConfig) => void
  /** The stream that is edited; null for a new one. */
  stored: StreamConfig | null
  issues: StreamIssue[]
  refused?: string
}

const MIRROR_SUBJECTS_REASON = 'A mirror copies the messages of its origin and takes no subjects; these are not sent.'

export function StreamFormFields(props: Props) {
  return (
    <ConfigForm
      {...props}
      fields={STREAM_FIELDS}
      sections={STREAM_SECTIONS}
      open={props.stored ? ['basic'] : ['basic', 'limits', 'retention', 'advanced']}
      lockedReason={(key) => (key === 'subjects' && isMirrorConfigured(props.value) ? MIRROR_SUBJECTS_REASON : undefined)}
    />
  )
}
