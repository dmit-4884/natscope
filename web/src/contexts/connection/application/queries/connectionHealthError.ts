import { getErrorReason } from '@/api/errors'

/** Natscope has no such saved connection any more. */
export function isConnectionGone(error: unknown): boolean {
  return getErrorReason(error) === 'CONNECTION_NOT_FOUND'
}

/** The connection was up and broke; natscope is getting it back. A server never reached is another matter. */
export function isLinkLost(error: unknown): boolean {
  return getErrorReason(error) === 'NATS_CONNECTION_CLOSED'
}
