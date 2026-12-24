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

type ListDirection = 'forward' | 'backward'

/** Where the list goes: a start time is looked for from the past on, whatever the order of the list. */
export function readingDirection(filters: FilterValues, listDirection: ListDirection): ListDirection {
  return parseLocalTime(filters.startDate) !== null ? 'forward' : listDirection
}

/**
 * What is wrong with the filters, by field; nothing is searched until it is put right. The list may stand still with a
 * mistake that came later: without the start time, or with another order in the preferences, a stop can be behind the start.
 */
export function filterErrors(filters: FilterValues, listDirection: ListDirection): Partial<Record<'header' | 'stopSequence' | 'stopDate', string>> {
  const errors: ReturnType<typeof filterErrors> = {}
  const { startSequence, stopSequence, header } = filters
  const forward = readingDirection(filters, listDirection) === 'forward'
  const way = forward ? 'The list goes from old to new' : 'The list goes from new to old'

  if (header.trim() && !headerCondition(header)) errors.header = 'Enter the name of the header before the "=".'
  if (startSequence !== null && stopSequence !== null && (forward ? stopSequence < startSequence : stopSequence > startSequence)) {
    errors.stopSequence = `${way}, so it stops at ${startSequence} or ${forward ? 'above' : 'below'}.`
  }
  const start = parseLocalTime(filters.startDate)
  const stop = parseLocalTime(filters.stopDate)
  if (start !== null && stop !== null && stop < start) errors.stopDate = `${way}, so it stops at the start time or after it.`
  return errors
}

/** The filters as they work: what does nothing, such as spaces around a text, is not kept, so no chip shows it. */
export function tidyFilters(filters: FilterValues): FilterValues {
  const text = filters.contentFilter
  return {
    ...filters,
    subject: filters.subject.trim(),
    // "Name=" asks for any value, which is what the name alone does.
    header: filters.header.trim().replace(/^([^=]+?)\s*=$/, '$1'),
    contentFilter: filters.contentRegex && text.trim() ? text : text.trim(),
    contentRegex: filters.contentRegex && text.trim() !== '',
  }
}

/** Whether the list has to be searched for. Paging starts at a sequence or at a time, and only a search knows both. */
export function isSearchFilter(filters: FilterValues): boolean {
  return (
    !!filters.contentFilter.trim() ||
    !!headerCondition(filters.header) ||
    filters.stopSequence != null ||
    !!filters.stopDate ||
    (filters.startSequence != null && !!filters.startDate)
  )
}

function conditionsOf(filters: FilterValues, listDirection: ListDirection): SearchQuery {
  const startTime = parseLocalTime(filters.startDate)
  const stopTime = parseLocalTime(filters.stopDate)
  const direction = readingDirection(filters, listDirection)
  const forward = direction === 'forward'
  const header = headerCondition(filters.header)
  const { subject, contentFilter, contentRegex } = tidyFilters(filters)

  const query: SearchQuery = { direction }
  if (subject) query.subject_filter = subject
  if (contentFilter) {
    query.text = contentFilter
    query.regex = contentRegex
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

export function toSearchQuery(filters: FilterValues, listDirection: ListDirection): SearchQuery | null {
  return isSearchFilter(filters) ? conditionsOf(filters, listDirection) : null
}

/** The search that finds everything the filters allow, oldest first; null when at most the subject is filtered. */
export function toExportQuery(filters: FilterValues, listDirection: ListDirection): SearchQuery | null {
  if (!isSearchFilter(filters) && filters.startSequence == null && !filters.startDate) return null
  return { ...conditionsOf(filters, listDirection), direction: 'forward' }
}
