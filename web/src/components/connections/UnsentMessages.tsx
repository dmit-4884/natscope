import { useState } from 'react'
import { Button, CopyButton } from '@/components/ui'
import { dropConnectionDrafts } from '@/stores/drafts/draftStore'
import { unsentMessages } from '@/stores/drafts/publishDraft'
import { unsentRequest } from '@/stores/drafts/requestDraft'

function readUnsent(connectionId: string) {
  const request = unsentRequest(connectionId)
  return [
    ...unsentMessages(connectionId).map(({ streamName, pattern, message }) => ({
      place: `${streamName} · ${pattern}`,
      text: message.messageJson,
      headers: message.headers,
    })),
    ...(request ? [{ place: `Request · ${request.subject || 'no subject'}`, text: request.payload, headers: request.headers }] : []),
  ]
}

/** The messages typed for a connection whose pages are gone, for the user to take along. */
export function UnsentMessages({ connectionId }: { connectionId: string }) {
  const [messages, setMessages] = useState(() => readUnsent(connectionId))
  if (messages.length === 0) return null

  const discard = () => {
    dropConnectionDrafts(connectionId)
    setMessages([])
  }

  return (
    <section aria-label="Unsent messages" className="bg-surface-primary rounded-lg shadow-sm border border-border overflow-hidden mb-4">
      <div className="px-4 py-3 bg-surface-secondary border-b border-border flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-700">Unsent messages of this connection</h2>
        <Button size="sm" variant="ghost" onClick={discard}>
          Discard
        </Button>
      </div>
      <ul className="divide-y divide-gray-100">
        {messages.map(({ place, text, headers }) => (
          <li key={place} className="px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm font-medium text-content-primary" title={place}>
                {place}
              </span>
              <CopyButton value={text} variant="inline" size="sm" />
            </div>
            {headers.length > 0 && (
              <p className="mt-1 text-xs font-mono text-content-tertiary break-all whitespace-pre-wrap">
                {headers.map(({ key, value }) => `${key}: ${value}`).join('\n')}
              </p>
            )}
            <pre className="mt-1 max-h-40 overflow-auto text-xs font-mono text-content-secondary whitespace-pre-wrap break-all">{text}</pre>
          </li>
        ))}
      </ul>
    </section>
  )
}
