import type { LiveSubscriptionPolicyInput } from '@/contexts/settings'
import Tooltip from '@/components/common/Tooltip'
import { NumberField, WarningIcon } from '@/components/ui'
import { Section, Field } from '../SettingsPrimitives'
import type { HelpKey } from '../helpContent'

const MAX_DISPLAY_RATE = 10_000

const DISPLAY_ONLY = 'The limit is for the screen only: a line in the list marks the messages it skips, and they stay in the stream.'

interface Props {
  value: LiveSubscriptionPolicyInput
  onChange: (patch: Partial<LiveSubscriptionPolicyInput>) => void
  isOpen: boolean
  onToggle: () => void
  onHelp: (key: HelpKey) => void
}

export function LiveSubscriptionSection({ value, onChange, isOpen, onToggle, onHelp }: Props) {
  return (
    <Section
      title="Live"
      description="How the live views show messages"
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <Field label="Max display rate" description="Throttle messages to browser (msg/s, 0 = unlimited)" helpKey="live.maxDisplayRate" onHelp={onHelp}>
        <div className="relative">
          <NumberField
            size="sm"
            aria-label="Max display rate"
            className={value.maxDisplayRate ? 'pr-9' : undefined}
            min={0}
            max={MAX_DISPLAY_RATE}
            value={value.maxDisplayRate ?? 0}
            onChange={(rate) => onChange({ maxDisplayRate: rate })}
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
