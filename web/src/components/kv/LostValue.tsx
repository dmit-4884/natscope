import type { KVEntry } from '@/types/management'
import { formatDateTime } from '@/utils/formatters'
import { clip, valueLine } from './valuePreview'

const PREVIEW_CHARS = 80

function previewOf({ value, decoded }: KVEntry): string {
  if (decoded?.data === undefined) return valueLine(value)
  const json = JSON.stringify(decoded.data)
  return json.length > PREVIEW_CHARS ? `${clip(json, PREVIEW_CHARS)}…` : json
}

/** The value a removal takes away. `changed`: it is another one than the user has seen. */
export function LostValue({ entry, changed }: { entry: KVEntry; changed?: boolean }) {
  return (
    <div className="text-sm text-content-secondary" data-testid="kv-lost-value">
      {changed && <p className="mb-1 font-medium text-status-error-text">Nothing was removed: the key was changed since you opened it. It holds a new value now:</p>}
      <p className="text-xs text-content-tertiary">
        Revision {entry.revision}, {formatDateTime(entry.created)}
      </p>
      <p className="mt-1 font-mono text-xs break-all">{previewOf(entry)}</p>
    </div>
  )
}
