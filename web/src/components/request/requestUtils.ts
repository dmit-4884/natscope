import { Code } from '@connectrpc/connect'
import { getErrorReason, isErrorCode } from '@/api/errors'
import type { RequestMessageRequest } from '@/contexts/messages'
import { matchSubject } from '@/shared/domain/subjectMatch'
import { hasOwn } from '@/utils/hasOwn'
import { rowsOfHeaders } from '@/utils/messageHeaders'
import { shellQuote } from '@/utils/shell'

export const REQUEST_TIMEOUT_OPTIONS_MS = [500, 1000, 2000, 5000, 10000, 30000, 60000]

export type RequestFailureKind = 'no-responders' | 'timeout' | 'disconnected' | 'canceled' | 'error'

export interface ReplyTypeCandidate {
  id: string
  fullName: string
  sourceId: string
}

const REQUEST_SUFFIX = 'Request'
const REPLY_SUFFIXES = ['Response', 'Reply', 'Result']

export function formatTimeout(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${ms / 1000} s`
}

export function literalSubjectError(subject: string): string | null {
  const trimmed = subject.trim()
  if (!trimmed) return null
  if (/\s/.test(trimmed)) return 'A subject cannot contain spaces'
  const tokens = trimmed.split('.')
  if (tokens.some((t) => t === '')) return 'A subject cannot have empty tokens'
  if (tokens.some((t) => t === '*' || t === '>')) return 'Requests need a literal subject without * or > wildcards'
  return null
}

export function literalSubjects(patterns: string[]): string[] {
  return patterns.filter((p) => literalSubjectError(p) === null && p.trim() !== '')
}

/** The value stored under the subject, or under a wildcard endpoint subject that covers it. */
export function lookupBySubject<T>(record: Record<string, T>, subject: string): T | undefined {
  if (!subject) return undefined
  if (hasOwn(record, subject)) return record[subject]
  const pattern = Object.keys(record).find((key) => /[*>]/.test(key) && matchSubject(subject, key))
  return pattern === undefined ? undefined : record[pattern]
}

/** The start and end of the first wildcard token, for selecting it in the subject field. */
export function firstWildcardRange(subject: string): [number, number] | null {
  let at = 0
  for (const token of subject.split('.')) {
    if (token === '*' || token === '>') return [at, at + 1]
    at += token.length + 1
  }
  return null
}

/** The nats CLI command that sends the same request. */
export function requestCliCommand(request: Pick<RequestMessageRequest, 'subject' | 'data' | 'headers' | 'timeout_ms'>): string {
  const parts = ['nats request']
  for (const { key, value } of rowsOfHeaders(request.headers)) parts.push(`-H ${shellQuote(`${key}:${value}`)}`)
  if (request.timeout_ms) parts.push(`--timeout=${request.timeout_ms}ms`)
  if (/\{\{/.test(request.subject + request.data)) parts.push('--no-templates')
  // After -- a body like -5 or @x is no flag and no file any more.
  return [...parts, '--', shellQuote(request.subject), shellQuote(request.data)].join(' ')
}

export function requestFailureKind(error: unknown): RequestFailureKind {
  if (isErrorCode(error, Code.Canceled)) return 'canceled'
  switch (getErrorReason(error)) {
    case 'NATS_NO_RESPONDERS':
      return 'no-responders'
    case 'NATS_TIMEOUT':
    case 'DEADLINE_EXCEEDED':
      return 'timeout'
    case 'NATS_CONNECTION_CLOSED':
      return 'disconnected'
    default:
      return 'error'
  }
}

export function guessReplyType(
  requestType: string | undefined,
  sourceId: string | undefined,
  candidates: ReplyTypeCandidate[],
): string {
  if (!requestType || !sourceId || !requestType.endsWith(REQUEST_SUFFIX)) return ''
  const stem = requestType.slice(0, -REQUEST_SUFFIX.length)
  for (const suffix of REPLY_SUFFIXES) {
    const match = candidates.find((c) => c.sourceId === sourceId && c.fullName === stem + suffix)
    if (match) return match.id
  }
  return ''
}
