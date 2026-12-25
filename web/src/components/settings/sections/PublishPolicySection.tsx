import { NS_PER_SECOND } from '@/utils/duration'
import { DurationField } from '@/components/ui'
import { SETTING_BOUNDS, type PublishPolicyInput } from '@/contexts/settings'
import { Section, Field } from '../SettingsPrimitives'
import type { HelpKey } from '../helpContent'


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
          min={SETTING_BOUNDS.publishTimeoutSec.min * NS_PER_SECOND}
          max={SETTING_BOUNDS.publishTimeoutSec.max * NS_PER_SECOND}
          wholeSeconds
          value={(value.publishTimeoutSec ?? 10) * NS_PER_SECOND}
          onChange={(ns) => onChange({ publishTimeoutSec: ns / NS_PER_SECOND })}
        />
      </Field>
    </Section>
  )
}
