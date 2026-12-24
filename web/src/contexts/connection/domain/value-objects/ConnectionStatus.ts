export type ReportedHealthStatus = 'connected' | 'not_responding' | 'reconnecting' | 'disconnected'

/** `natscope_down`: natscope itself does not answer, so nothing is known about NATS. */
export type ConnectionStatus = 'connecting' | 'natscope_down' | ReportedHealthStatus

export interface ConnectionStatusInput {
  reported?: ReportedHealthStatus
  isPending: boolean
  hasError: boolean
  isNatscopeDown: boolean
  /** Natscope lost the connection and keeps trying to get it back. */
  isLinkLost: boolean
}

export function resolveConnectionStatus({
  reported,
  isPending,
  hasError,
  isNatscopeDown,
  isLinkLost,
}: ConnectionStatusInput): ConnectionStatus {
  if (isNatscopeDown) return 'natscope_down'
  if (isLinkLost) return 'reconnecting'
  if (hasError) return 'disconnected'
  if (isPending) return 'connecting'
  return reported ?? 'disconnected'
}
