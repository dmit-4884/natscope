import type { StreamPurgeRequest } from '@/types/management'
import type { Int } from '@/utils/numbers'
import { validateSubject } from '@/shared/domain/subjectRules'

export type PurgeLimitMode = 'all' | 'sequence' | 'keep'

export interface PurgeFormState {
  filter: string
  mode: PurgeLimitMode
  /** null until it is typed. */
  sequence: Int | null
  keep: Int | null
}

export const EMPTY_PURGE_FORM: PurgeFormState = { filter: '', mode: 'all', sequence: null, keep: null }

export const PURGE_MODE_OPTIONS: ReadonlyArray<{ value: PurgeLimitMode; label: string }> = [
  { value: 'all', label: 'All matching messages' },
  { value: 'sequence', label: 'Up to a sequence' },
  { value: 'keep', label: 'Keep the last N messages' },
]

/** What is wrong with the subject filter; an empty one means every subject. */
export function getPurgeFilterError(form: PurgeFormState): string | undefined {
  return validateSubject(form.filter)
}

export function getPurgeFormError(form: PurgeFormState): string | undefined {
  if (form.mode === 'sequence' && form.sequence === null) {
    return 'Enter a sequence number of 1 or higher.'
  }
  if (form.mode === 'keep' && form.keep === null) {
    return 'Enter a message count of 1 or higher.'
  }
  return undefined
}

export function buildPurgeRequest(form: PurgeFormState): StreamPurgeRequest | undefined {
  if (getPurgeFormError(form)) return undefined

  const request: StreamPurgeRequest = {}
  const filter = form.filter.trim()
  if (filter) request.filter = filter
  if (form.mode === 'sequence' && form.sequence !== null) request.seq = form.sequence
  if (form.mode === 'keep' && form.keep !== null) request.keep = form.keep

  return Object.keys(request).length > 0 ? request : undefined
}
