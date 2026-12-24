import { isGap, type WatchedChange } from '@/contexts/kv'
import { formatTime } from '@/utils/formatters'
import { OperationBadge } from './KeyHistory'
import { valueLine } from './valuePreview'

interface KeyChangesProps {
  /** Newest first. */
  changes: WatchedChange[]
  selected: string
  onSelect: (name: string) => void
}

/** What the live watch has reported, and what it cannot report. */
export function KeyChanges({ changes, selected, onSelect }: KeyChangesProps) {
  return (
    <>
      {changes.length === 0 && (
        <p className="p-4 text-center text-sm text-content-tertiary">No changes yet. Changes made from now on show up here.</p>
      )}
      <ul>
        {changes.map((change) =>
          isGap(change) ? (
            <li key={`gap-${change.until}`} className="border-b bg-status-warning-bg p-2 text-2xs text-status-warning-text" data-testid="kv-changes-gap">
              Not watched for a while before {formatTime(change.until)}. Changes from that time are not listed; the keys were read again.
            </li>
          ) : (
            <li key={`${change.revision}-${change.key}`} className="border-b">
              <button
                type="button"
                className={`w-full text-left p-2 hover:bg-surface-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus ${
                  selected === change.key ? 'bg-accent-light' : ''
                }`}
                onClick={() => onSelect(change.key)}
              >
                <span className="flex items-center gap-2">
                  <span className="font-mono text-sm truncate min-w-0" title={change.key}>{change.key}</span>
                  <OperationBadge operation={change.operation} />
                </span>
                <span className="block text-2xs text-content-tertiary truncate">
                  rev {change.revision} · {formatTime(change.created)}
                  {change.operation === 'put' && ` · ${valueLine(change.value, change.size)}`}
                </span>
              </button>
            </li>
          ),
        )}
      </ul>
      <p className="p-3 text-2xs text-content-tertiary">
        Not listed: changes made while this tab is hidden or the connection is down, keys that expire in a bucket without a key TTL
        marker, and a cleared bucket. The list of keys follows those within a few seconds.
      </p>
    </>
  )
}
