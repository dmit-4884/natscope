import type { ConnectionStatus } from '@/contexts/connection'

interface StatusView {
  label: string
  dot: string
  text: string
  tone: 'success' | 'warning' | 'error'
}

const WARNING = { dot: 'bg-amber-500 animate-pulse', text: 'text-status-warning-text', tone: 'warning' } as const
const ERROR = { dot: 'bg-red-500', text: 'text-status-error-text', tone: 'error' } as const

/** How a connection status looks and what it is called, wherever it is shown. */
export const STATUS_VIEW: Record<ConnectionStatus, StatusView> = {
  connecting: { label: 'Connecting', ...WARNING },
  connected: { label: 'Connected', dot: 'bg-green-500', text: 'text-status-success-text', tone: 'success' },
  reconnecting: { label: 'Reconnecting', ...WARNING },
  not_responding: { label: 'NATS does not answer', ...ERROR },
  disconnected: { label: 'Not connected', ...ERROR },
  natscope_down: { label: 'Natscope does not answer', ...ERROR },
}
