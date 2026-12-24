import { getErrorMessage } from '@/api/errors'
import { WarningIcon } from './icons'

interface StaleNoticeProps {
  /** Why the last refresh failed; nothing is shown without it. */
  error: unknown
  className?: string
  'data-testid'?: string
}

/** Stands above data that is still on the screen although reading it again failed. */
export function StaleNotice({ error, className = '', ...props }: StaleNoticeProps) {
  if (error == null) return null
  return (
    <div
      role="status"
      className={`flex items-start gap-2 rounded-md border border-status-warning-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning-text ${className}`}
      {...props}
    >
      <WarningIcon className="w-3.5 h-3.5 mt-0.5 shrink-0" />
      <span>The last refresh failed ({getErrorMessage(error)}); this is what was loaded before.</span>
    </div>
  )
}
