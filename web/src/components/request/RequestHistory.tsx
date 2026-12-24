import type { RequestEntry } from '@/contexts/messages'
import { RefreshIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { useToday } from '@/hooks/useToday'
import { formatDateTime, formatDayTime } from '@/utils/formatters'
import { describeOutcome, type OutcomeTone } from './requestOutcome'

const DOT: Record<OutcomeTone, string> = {
  success: 'bg-status-success-border',
  warning: 'bg-status-warning-border',
  error: 'bg-status-error-border',
  neutral: 'bg-content-muted',
}

interface Props {
  entries: RequestEntry[]
  shownId: number | undefined
  onShow: (id: number) => void
  onReuse: (entry: RequestEntry) => void
}

export function RequestHistory({ entries, shownId, onShow, onReuse }: Props) {
  const today = useToday()
  return (
    <ul aria-label="Sent requests" className="max-h-60 shrink-0 divide-y divide-gray-100 overflow-auto border-b border-border bg-surface-secondary">
      {entries.map((entry) => {
        const outcome = describeOutcome(entry.state)
        const subject = entry.state.variables?.subject ?? ''
        const shown = entry.id === shownId
        return (
          <li key={entry.id} className={`flex items-center ${shown ? 'bg-accent-light' : 'hover:bg-surface-tertiary'}`}>
            <button
              type="button"
              onClick={() => onShow(entry.id)}
              aria-current={shown || undefined}
              className="flex min-w-0 flex-1 items-center gap-2 py-2 pl-4 pr-2 text-left"
            >
              <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${DOT[outcome.tone]}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-xs text-content-primary" title={subject}>
                  {subject}
                </span>
                <span className="block truncate text-xs text-content-tertiary" title={formatDateTime(entry.state.submittedAt)}>
                  {formatDayTime(entry.state.submittedAt, today)} · {outcome.text}
                </span>
              </span>
            </button>
            <Tooltip content="Put this request back into the form">
              <button
                type="button"
                onClick={() => onReuse(entry)}
                aria-label={`Use the request to ${subject} again`}
                className="mr-2 rounded p-2 text-content-muted transition-colors hover:bg-surface-hover hover:text-accent"
              >
                <RefreshIcon className="h-4 w-4" />
              </button>
            </Tooltip>
          </li>
        )
      })}
    </ul>
  )
}
