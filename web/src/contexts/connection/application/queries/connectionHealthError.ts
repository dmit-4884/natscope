import { ConnectError, Code } from '@connectrpc/connect'
import { getErrorReason } from '@/api/errors'

/** Natscope has no such saved connection any more. */
export function isConnectionGone(error: unknown): boolean {
  return getErrorReason(error) === 'CONNECTION_NOT_FOUND'
}

export function isTransientHealthError(error: unknown): boolean {
  if (!(error instanceof ConnectError)) return false
  if (error.code === Code.Unavailable) return true
  return getErrorReason(error) === 'NATS_CONNECTION_CLOSED'
}
