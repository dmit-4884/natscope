import { Code } from '@connectrpc/connect'
import { getErrorReason, isErrorCode } from '@/api/errors'

const RETRY_FIRST_MS = 1_000

/** Asking again brings the same answer: a right is missing, the stream is gone, or the request itself is wrong. */
const FINAL_CODES = [Code.InvalidArgument, Code.PermissionDenied, Code.Unauthenticated, Code.NotFound, Code.FailedPrecondition]

const PLACE_CAUSES: Record<string, 'too_many' | 'taken_over'> = { LIVE_TOO_MANY: 'too_many', LIVE_TAKEN_OVER: 'taken_over' }

/** How long to wait before the next attempt after so many failed ones in a row, at least one. */
export function retryDelay(failures: number, maxMs: number): number {
  return Math.min(maxMs, RETRY_FIRST_MS * 2 ** (failures - 1))
}

/** Whether a stream that ended with error is not worth another attempt. */
export function isFinalRefusal(error: unknown): boolean {
  return FINAL_CODES.some((code) => isErrorCode(error, code))
}

/** The browser has a few live views: how other tabs came to hold them, or null when error is about something else. */
export function lostPlace(error: unknown): 'too_many' | 'taken_over' | null {
  return PLACE_CAUSES[getErrorReason(error) ?? ''] ?? null
}
