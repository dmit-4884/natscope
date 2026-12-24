import { MESSAGE_FETCH_POLICY_DEFAULTS, type MessageFetchPolicyInput } from '@/contexts/settings'
import { Dropdown, NumberField, Toggle } from '@/components/ui'
import { Section, Field } from '../SettingsPrimitives'
import type { HelpKey } from '../helpContent'

interface Props {
  value: MessageFetchPolicyInput
  onChange: (patch: Partial<MessageFetchPolicyInput>) => void
  isOpen: boolean
  onToggle: () => void
  onHelp: (key: HelpKey) => void
}

export function MessageFetchPolicySection({ value, onChange, isOpen, onToggle, onHelp }: Props) {
  return (
    <Section
      title="Messages"
      description="Configure how messages are fetched and displayed in history mode"
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <Field label="Fetch method" description="How messages are retrieved from streams" helpKey="messages.fetchMethod" onHelp={onHelp}>
        <Dropdown
          size="sm"
          value={value.fetchMethod ?? 'consumer'}
          onChange={(v) => onChange({ fetchMethod: v })}
          options={[
            { value: 'direct', label: 'Direct' },
            { value: 'consumer', label: 'Consumer' },
          ]}
        />
      </Field>

      <Field label="Default page size" description="How many messages the list loads at once" helpKey="messages.defaultPageSize" onHelp={onHelp}>
        <Dropdown
          size="sm"
          value={String(value.defaultPageSize ?? 50)}
          onChange={(v) => onChange({ defaultPageSize: Number(v) })}
          options={[
            { value: '25', label: '25' },
            { value: '50', label: '50' },
            { value: '100', label: '100' },
            { value: '250', label: '250' },
            { value: '500', label: '500' },
          ]}
        />
      </Field>

      <Field label="Default direction" description="Initial sort direction for history" helpKey="messages.defaultDirection" onHelp={onHelp}>
        <Dropdown
          size="sm"
          value={value.defaultDirection ?? 'backward'}
          onChange={(v) => onChange({ defaultDirection: v })}
          options={[
            { value: 'backward', label: 'Backward' },
            { value: 'forward', label: 'Forward' },
          ]}
        />
      </Field>

      <Field
        label="Preview payload cap (KB)"
        description="How much of a payload the list and the live view load, 0 = all of it. The details of a longer message offer to load the rest."
        helpKey="messages.maxPayloadBytesInList"
        onHelp={onHelp}
      >
        <NumberField
          size="sm"
          min={0}
          max={64}
          // VO holds bytes; UI talks KB so the number stays readable.
          value={Math.round((value.maxPayloadBytesInList ?? MESSAGE_FETCH_POLICY_DEFAULTS.maxPayloadBytesInList) / 1024)}
          onChange={(kb) => onChange({ maxPayloadBytesInList: kb * 1024 })}
        />
      </Field>

      <Field
        label="Detect message types"
        description="Decode binary payloads on subjects without a mapping as the Protobuf type that fits them best"
        helpKey="messages.detectTypes"
        onHelp={onHelp}
      >
        <div className="flex items-center justify-end h-8">
          <Toggle
            checked={value.detectTypes ?? true}
            onChange={(next) => onChange({ detectTypes: next })}
            label="Detect message types"
            testId="detect-types"
          />
        </div>
      </Field>
    </Section>
  )
}
