import { MESSAGE_FETCH_POLICY_DEFAULTS, SETTING_BOUNDS, type MessageFetchPolicyInput } from '@/contexts/settings'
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

const PAGE_SIZES = [25, 50, 100, 250, 500]

/** The sizes to choose from, with the one a script or an import has set. */
const pageSizes = (current = 50) => (PAGE_SIZES.includes(current) ? PAGE_SIZES : [...PAGE_SIZES, current].sort((a, b) => a - b))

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
          options={pageSizes(value.defaultPageSize).map((size) => ({ value: String(size), label: String(size) }))}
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
          min={SETTING_BOUNDS.maxPayloadBytesInList.min}
          max={SETTING_BOUNDS.maxPayloadBytesInList.max / 1024}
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
