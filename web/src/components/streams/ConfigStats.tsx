import Tooltip from '@/components/common/Tooltip'
import { InfoIcon } from '@/components/ui'
import { formatCount } from '@/utils/formatters'

const VALUE_COLORS = { warning: 'text-status-warning-text', error: 'text-status-error-text' }

interface StatCardProps {
  label: string
  value: string | number
  highlight?: keyof typeof VALUE_COLORS
  hint?: string
}

/** One figure of a stream or a consumer. */
export function StatCard({ label, value, highlight, hint }: StatCardProps) {
  return (
    <div className="min-w-0 bg-surface-primary rounded-lg border p-3">
      <div className="text-xs text-content-tertiary mb-1 flex items-center gap-1">
        {label}
        {hint && <HelpIcon hint={hint} />}
      </div>
      <div className={`text-xl font-semibold ${highlight ? VALUE_COLORS[highlight] : 'text-content-primary'}`}>
        {typeof value === 'number' ? formatCount(value) : value}
      </div>
    </div>
  )
}

interface ConfigRowProps {
  label: string
  value: string
  mono?: boolean
  hint?: string
}

/** One setting of a stream or a consumer. */
export function ConfigRow({ label, value, mono, hint }: ConfigRowProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 py-2 border-b border-gray-100 last:border-b-0">
      <span className="text-sm text-content-tertiary flex items-center gap-1 shrink-0">
        {label}
        {hint && <HelpIcon hint={hint} />}
      </span>
      <span
        className={`text-content-primary font-medium max-w-full ${mono ? 'font-mono text-xs break-all' : 'text-sm break-words'}`}
        title={value}
      >
        {value}
      </span>
    </div>
  )
}

function HelpIcon({ hint }: { hint: string }) {
  return (
    <Tooltip content={hint} position="bottom">
      <InfoIcon className="w-3.5 h-3.5 text-content-muted hover:text-content-tertiary" />
    </Tooltip>
  )
}
