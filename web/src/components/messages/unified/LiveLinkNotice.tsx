import { useEffect, useState } from 'react'
import { Button } from '@/components/ui'
import type { FeedLink } from '@/contexts/live'

const CONNECTING_DELAY_MS = 200

const PLACES = 'A browser opens six connections to one address, and every live view keeps one busy, so only four are live at once.'

function describe(link: FeedLink): { text: string; action?: string; tone: 'warning' | 'error' } | null {
  switch (link.status) {
    case 'connecting':
      return { text: 'Connecting…', tone: 'warning' }
    case 'live':
      return link.natsDown ? { text: 'Natscope has lost the NATS server and reconnects…', tone: 'warning' } : null
    case 'reconnecting':
      return { text: `Not live: ${link.error}. Trying again…`, action: 'Reconnect now', tone: 'warning' }
    case 'stopped':
      if (link.cause === 'too_many') return { text: `This tab is not live: other tabs of this browser are. ${PLACES}`, action: 'Make it live here', tone: 'warning' }
      if (link.cause === 'taken_over') return { text: `This tab is not live any more: another tab went live instead. ${PLACES}`, action: 'Make it live here', tone: 'warning' }
      return { text: `Not live: ${link.error}`, action: 'Reconnect', tone: 'error' }
    default:
      return null
  }
}

/** Says why a live view is not live, and offers a way back. */
export function LiveLinkNotice({ link, onConnect }: { link: FeedLink; onConnect: () => void }) {
  const [connectingLong, setConnectingLong] = useState(false)
  const connecting = link.status === 'connecting'
  useEffect(() => {
    if (!connecting) return
    const timer = setTimeout(() => setConnectingLong(true), CONNECTING_DELAY_MS)
    return () => {
      clearTimeout(timer)
      setConnectingLong(false)
    }
  }, [connecting])

  const notice = describe(link)
  if (!notice || (connecting && !connectingLong)) return null
  return (
    <div
      role="status"
      data-testid="live-notice"
      className={`px-4 py-2 text-sm border-b flex flex-wrap items-center gap-x-3 gap-y-1 ${
        notice.tone === 'error' ? 'bg-status-error-bg text-status-error-text' : 'bg-status-warning-bg text-status-warning-text'
      }`}
    >
      <span className="min-w-0 break-words">{notice.text}</span>
      {notice.action && (
        <Button size="sm" variant="secondary" onClick={onConnect}>
          {notice.action}
        </Button>
      )}
    </div>
  )
}
