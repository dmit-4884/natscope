import { NumberInput } from '@/components/ui'
import type { PublishPolicyInput } from '@/contexts/settings'
import { Section, Field } from '../SettingsPrimitives'

const MAX_TIMEOUT_SEC = 300

interface Props {
  value: PublishPolicyInput
  onChange: (patch: Partial<PublishPolicyInput>) => void
  isOpen: boolean
  onToggle: () => void
  onHelp: (key: string) => void
}

export function PublishPolicySection({ value, onChange, isOpen, onToggle, onHelp }: Props) {
  return (
    <Section
      title="Publish"
      description="Configure message publishing behavior"
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <Field label="Publish timeout" description={`JetStream ack timeout in seconds, up to ${MAX_TIMEOUT_SEC}`} helpKey="publish.publishTimeoutSec" onHelp={onHelp}>
        <NumberInput
          size="sm"
          min={1}
          max={MAX_TIMEOUT_SEC}
          step={1}
          value={value.publishTimeoutSec ?? 10}
          onChange={(sec) => onChange({ publishTimeoutSec: Math.min(MAX_TIMEOUT_SEC, Math.max(1, sec)) })}
        />
      </Field>
    </Section>
  )
}
