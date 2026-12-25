import { DurationField } from '@/components/ui'
import { SETTING_BOUNDS, type PublishPolicyInput } from '@/contexts/settings'
import { Section, Field } from '../SettingsPrimitives'
import type { HelpKey } from '../helpContent'

const SECOND = 1_000_000_000

interface Props {
  value: PublishPolicyInput
  onChange: (patch: Partial<PublishPolicyInput>) => void
  isOpen: boolean
  onToggle: () => void
  onHelp: (key: HelpKey) => void
}

export function PublishPolicySection({ value, onChange, isOpen, onToggle, onHelp }: Props) {
  return (
    <Section
      title="Publish"
      description="Configure message publishing behavior"
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <Field label="Publish timeout" description="How long to wait for the ack of JetStream, up to 5m" helpKey="publish.publishTimeoutSec" onHelp={onHelp}>
        <DurationField
          size="sm"
          required
          min={SETTING_BOUNDS.publishTimeoutSec.min * SECOND}
          max={SETTING_BOUNDS.publishTimeoutSec.max * SECOND}
          wholeSeconds
          value={(value.publishTimeoutSec ?? 10) * SECOND}
          onChange={(ns) => onChange({ publishTimeoutSec: ns / SECOND })}
        />
      </Field>
    </Section>
  )
}
