import type { LiveSubscriptionPolicyInput } from '@/contexts/settings'
import Tooltip from '@/components/common/Tooltip'
import { Dropdown, NumberInput, WarningIcon } from '@/components/ui'
import { Section, Field } from '../SettingsPrimitives'

const MAX_DISPLAY_RATE = 10_000

const DISPLAY_ONLY = 'Throttle is display-only — messages over the limit are skipped in the live view but remain in the stream.'

interface Props {
  value: LiveSubscriptionPolicyInput
  onChange: (patch: Partial<LiveSubscriptionPolicyInput>) => void
  isOpen: boolean
  onToggle: () => void
  onHelp: (key: string) => void
}

export function LiveSubscriptionSection({ value, onChange, isOpen, onToggle, onHelp }: Props) {
  return (
    <Section
      title="Live"
      description="Configure real-time message subscription behavior"
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <Field label="Subscription mode" description="How to subscribe for live messages" helpKey="live.subscriptionMode" onHelp={onHelp}>
        <Dropdown
          size="sm"
          value={value.subscriptionMode ?? 'core_nats'}
          onChange={(v) => onChange({ subscriptionMode: v })}
          options={[
            { value: 'core_nats', label: 'Core NATS' },
            { value: 'jetstream_ordered', label: 'JetStream Ordered' },
          ]}
        />
      </Field>

      <Field label="Max display rate" description="Throttle messages to browser (msg/s, 0 = unlimited)" helpKey="live.maxDisplayRate" onHelp={onHelp}>
        <div className="relative">
          <NumberInput
            size="sm"
            aria-label="Max display rate"
            className={value.maxDisplayRate ? 'pr-9' : undefined}
            min={0}
            max={MAX_DISPLAY_RATE}
            step={1}
            value={value.maxDisplayRate ?? 0}
            onChange={(rate) => onChange({ maxDisplayRate: Math.min(MAX_DISPLAY_RATE, Math.max(0, rate)) })}
          />
          {value.maxDisplayRate != null && value.maxDisplayRate > 0 && (
            <span className="absolute inset-y-0 right-2 flex items-center">
              <Tooltip content={DISPLAY_ONLY} position="left">
                <span className="text-amber-500 cursor-help" tabIndex={0} aria-label={DISPLAY_ONLY}>
                  <WarningIcon className="w-4 h-4" />
                </span>
              </Tooltip>
            </span>
          )}
        </div>
      </Field>
    </Section>
  )
}
