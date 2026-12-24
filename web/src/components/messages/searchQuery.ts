import type { FilterValues } from '@/types/messages'
import { parseLocalTime } from '@/utils/localTime'
import type { SearchQuery } from './unified/useMessageSearch'

const MINUTE_END_MS = 59_999

export const EMPTY_FILTERS: FilterValues = {
  subject: '',
  startSequence: null,
  startDate: null,
  contentFilter: '',
  contentRegex: false,
  header: '',
  stopSequence: null,
  stopDate: null,
}

/** Reads the header filter, "Name" or "Name=value"; null when it is empty. */
export function headerCondition(header: string): { name: string; value?: string } | null {
  const [name, ...value] = header.split('=')
  return name.trim() ? { name: name.trim(), value: value.length > 0 ? value.join('=').trim() : undefined } : null
}

/** The filters that apply to messages as they arrive; the others pick a place in the history. */
export function liveFilters(filters: FilterValues): FilterValues {
  return { ...filters, startSequence: null, startDate: null, stopSequence: null, stopDate: null }
}

export function isSearchFilter(filters: FilterValues): boolean {
  return !!filters.contentFilter.trim() || !!headerCondition(filters.header) || filters.stopSequence != null || !!filters.stopDate
}

export function toSearchQuery(filters: FilterValues, listDirection: 'forward' | 'backward'): SearchQuery | null {
  if (!isSearchFilter(filters)) return null

  const startTime = parseLocalTime(filters.startDate)
  const stopTime = parseLocalTime(filters.stopDate)
  const direction = startTime != null ? 'forward' : listDirection
  const forward = direction === 'forward'
  const header = headerCondition(filters.header)
  const text = filters.contentFilter.trim() && filters.contentRegex ? filters.contentFilter : filters.contentFilter.trim()
  const subject = filters.subject.trim()

  const query: SearchQuery = { direction }
  if (subject) query.subject_filter = subject
  if (text) {
    query.text = text
    query.regex = filters.contentRegex
  }
  if (header) {
    query.header_name = header.name
    query.header_value = header.value
  }
  if (filters.startSequence != null) query[forward ? 'from_seq' : 'to_seq'] = filters.startSequence
  if (filters.stopSequence != null) query[forward ? 'to_seq' : 'from_seq'] = filters.stopSequence
  if (startTime != null) query.from_time = startTime
  if (stopTime != null) {
    if (forward) query.to_time = stopTime + MINUTE_END_MS
    else query.from_time = stopTime
  }
  return query
}
