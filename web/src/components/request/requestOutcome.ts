import { NS_PER_MS } from '@/utils/duration'
import { getAccessDenial } from '@/api/errors'
import type { RequestEntry } from '@/contexts/messages'
import type { MessageHeaders } from '@/types/messages'
import { formatBytes, formatNanoseconds } from '@/utils/formatters'
import { requestFailureKind } from './requestUtils'

const SERVICE_ERROR_HEADER = 'Nats-Service-Error'
const SERVICE_ERROR_CODE_HEADER = 'Nats-Service-Error-Code'

export type OutcomeTone = 'success' | 'warning' | 'error' | 'neutral'

export interface ServiceError {
  message: string
  code: string | undefined
}

/** The error a NATS Micro service reports in its reply headers. */
export function serviceErrorOf(headers: MessageHeaders | undefined): ServiceError | null {
  const message = headers?.[SERVICE_ERROR_HEADER]?.[0]
  const code = headers?.[SERVICE_ERROR_CODE_HEADER]?.[0]
  return message || code ? { message: message ?? '', code } : null
}

export function replyMeta(reply: { duration_ms: number; size: number }): string {
  return `${formatNanoseconds(Math.round(reply.duration_ms * NS_PER_MS))} · ${formatBytes(reply.size)}`
}

export function describeOutcome(state: RequestEntry['state']): { tone: OutcomeTone; text: string } {
  if (state.status === 'pending') return { tone: 'neutral', text: 'Waiting for a reply…' }
  if (state.data) {
    const failure = serviceErrorOf(state.data.headers)
    if (failure) return { tone: 'error', text: `Service error ${failure.code ?? ''} · ${replyMeta(state.data)}`.replace('  ', ' ') }
    if (state.data.is_receipt) return { tone: 'warning', text: `Only stored in ${state.data.stored_in}` }
    return { tone: 'success', text: replyMeta(state.data) }
  }
  if (getAccessDenial(state.error)) return { tone: 'error', text: 'No permission' }
  switch (requestFailureKind(state.error)) {
    case 'no-responders':
      return { tone: 'warning', text: 'No responders' }
    case 'timeout':
      return { tone: 'warning', text: 'No reply in time' }
    case 'disconnected':
      return { tone: 'error', text: 'Connection lost' }
    case 'canceled':
      return { tone: 'neutral', text: 'Canceled' }
    default:
      return { tone: 'error', text: 'Failed' }
  }
}
