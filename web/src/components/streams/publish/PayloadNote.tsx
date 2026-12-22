import type { PayloadCheck } from './payloadCheck'

export function PayloadNote({ note }: { note: PayloadCheck['note'] }) {
  if (!note) return null
  return (
    <p
      role="status"
      data-testid="payload-note"
      className={`mt-2 text-xs ${note.warning ? 'text-status-warning-text' : 'text-content-tertiary'}`}
    >
      {note.text}
    </p>
  )
}
