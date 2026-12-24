import { useState, useRef, useEffect, useLayoutEffect, type ReactNode } from 'react'
import { CloseIcon, DateTimeField, FieldErrors, NumberField, SearchIcon, Toggle } from '@/components/ui'
import type { FilterValues } from '@/types/messages'
import { minutesAgoLocal, parseLocalTime, repeatedTimeNote, skippedTimeError, toLocalInput } from '@/utils/localTime'
import { validateSubject } from '../streams/config/streamConfigUtils'
import { EMPTY_FILTERS, filterErrors, readingDirection, tidyFilters } from './searchQuery'

const VIEWPORT_MARGIN_PX = 8
const ANCHOR_GAP_PX = 4
/** With less room than this under its button the panel takes the whole height, over the button. */
const MIN_ANCHORED_HEIGHT_PX = 320

interface AdvancedFiltersProps {
  filters: FilterValues
  /** The live view shows new messages, so the fields that pick a place in the history are left out. */
  live?: boolean
  /** The order of the list without a start time. */
  listDirection: 'forward' | 'backward'
  availableSubjects?: string[]
  onFiltersChange: (filters: FilterValues) => void
  onClose: () => void
}

function FieldHelp({ id, error, children }: { id?: string; error?: string; children: ReactNode }) {
  return (
    <p id={id} role={error ? 'alert' : undefined} className={`mt-1 text-xs ${error ? 'text-status-error-text' : 'text-content-muted'}`}>
      {error ?? children}
    </p>
  )
}

export default function AdvancedFilters({
  filters,
  live = false,
  listDirection,
  availableSubjects = [],
  onFiltersChange,
  onClose,
}: AdvancedFiltersProps) {
  const [localFilters, setLocalFilters] = useState<FilterValues>(filters)
  const [wrongFields, setWrongFields] = useState<string[]>([])
  /** Counts the resets: each one starts the fields anew, mistakes included. */
  const [resets, setResets] = useState(0)
  const [showSubjectSuggestions, setShowSubjectSuggestions] = useState(false)
  const subjectInputRef = useRef<HTMLInputElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLFormElement>(null)
  const [place, setPlace] = useState<{ top: number; left: number; maxHeight: number }>()

  useLayoutEffect(() => {
    const fit = () => {
      const panel = panelRef.current
      const anchor = panel?.parentElement?.getBoundingClientRect()
      if (!panel || !anchor) return
      // The visual viewport is the part an on-screen keyboard leaves free.
      const height = window.visualViewport?.height ?? window.innerHeight
      const below = anchor.bottom + ANCHOR_GAP_PX
      const top = height - below - VIEWPORT_MARGIN_PX >= MIN_ANCHORED_HEIGHT_PX ? below : VIEWPORT_MARGIN_PX
      const rightmost = window.innerWidth - panel.offsetWidth - VIEWPORT_MARGIN_PX
      setPlace({
        top,
        left: Math.max(VIEWPORT_MARGIN_PX, Math.min(anchor.left, rightmost)),
        maxHeight: height - top - VIEWPORT_MARGIN_PX,
      })
    }
    fit()
    window.addEventListener('resize', fit)
    window.visualViewport?.addEventListener('resize', fit)
    return () => {
      window.removeEventListener('resize', fit)
      window.visualViewport?.removeEventListener('resize', fit)
    }
  }, [])

  // Resync the local draft when the parent's filters actually change (e.g. a
  // chip is removed in the toolbar). Keying on the serialized value avoids
  // clobbering in-progress edits when the prop is a fresh object of equal value.
  const filtersKey = JSON.stringify(filters)
  useEffect(() => {
    setLocalFilters(filters)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey])

  // Filter suggestions based on input
  const filteredSuggestions = localFilters.subject
    ? availableSubjects.filter((s) =>
        s.toLowerCase().includes(localFilters.subject.toLowerCase())
      )
    : availableSubjects

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node) &&
        !subjectInputRef.current?.contains(event.target as Node)
      ) {
        setShowSubjectSuggestions(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (showSubjectSuggestions) setShowSubjectSuggestions(false)
      else onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [showSubjectSuggestions, onClose])

  const subjectError = validateSubject(localFilters.subject)

  const startError = skippedTimeError(localFilters.startDate)
  const startNote = repeatedTimeNote(parseLocalTime(localFilters.startDate))
  const errors = filterErrors(localFilters, listDirection)
  const cannotApply = !!subjectError || !!startError || !!errors.header || (!live && !!(errors.stopSequence ?? errors.stopDate)) || wrongFields.length > 0
  const newestFirst = readingDirection(localFilters, listDirection) === 'backward'

  const handleApply = () => {
    if (cannotApply) return
    onFiltersChange(tidyFilters(localFilters))
    onClose()
  }

  const handleReset = () => {
    setLocalFilters(EMPTY_FILTERS)
    setResets((count) => count + 1)
    onFiltersChange(EMPTY_FILTERS)
  }

  return (
    <form
      ref={panelRef}
      role="dialog"
      aria-label="Filters"
      onSubmit={(e) => {
        e.preventDefault()
        handleApply()
      }}
      style={place}
      // Fixed, because the message list clips whatever is wider than itself.
      className="fixed w-80 max-w-[calc(100vw-16px)] flex flex-col bg-surface-primary border border-border rounded-lg shadow-lg z-dropdown"
    >
      {/* Header */}
      <div className="shrink-0 px-4 py-3 border-b bg-surface-secondary flex items-center justify-between">
        <div className="flex items-center gap-2">
          <SearchIcon className="w-4 h-4 text-content-tertiary" />
          <span className="text-sm font-medium text-gray-700">Filters</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close filters"
          className="text-content-muted hover:text-content-secondary"
        >
          <CloseIcon className="w-4 h-4" />
        </button>
      </div>

      {/* Filters */}
      <div className="flex-1 min-h-0 p-4 space-y-4 overflow-auto">
        {/* Subject Filter */}
        <div>
          <label htmlFor="filter-subject" className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-1.5">
            <svg className="w-4 h-4 text-content-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
            </svg>
            Subject
          </label>
          <div className="relative">
            <input
              ref={subjectInputRef}
              id="filter-subject"
              type="text"
              value={localFilters.subject}
              onChange={(e) => setLocalFilters({ ...localFilters, subject: e.target.value })}
              onFocus={() => setShowSubjectSuggestions(true)}
              placeholder="e.g., orders.* or analytics.>"
              aria-invalid={!!subjectError}
              aria-describedby={subjectError ? 'filter-subject-error' : undefined}
              className="w-full px-3 py-2 text-sm border border-border-strong rounded-md focus:ring-2 focus:ring-border-focus focus:border-border-focus"
            />
            {/* Suggestions dropdown */}
            {showSubjectSuggestions && filteredSuggestions.length > 0 && (
              <div
                ref={dropdownRef}
                className="absolute z-40 mt-1 w-full bg-surface-primary border border-border-strong rounded-md shadow-lg max-h-48 overflow-auto"
              >
                {filteredSuggestions.map((subject, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setLocalFilters({ ...localFilters, subject })
                      setShowSubjectSuggestions(false)
                    }}
                    className="w-full px-3 py-2 text-left text-sm hover:bg-accent-light focus:bg-accent-light focus:outline-none truncate font-mono"
                    title={subject}
                  >
                    {localFilters.subject ? (
                      <span>
                        {subject
                          .split(new RegExp(`(${localFilters.subject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'))
                          .map((part, i) =>
                            part.toLowerCase() === localFilters.subject.toLowerCase() ? (
                              <mark key={i} className="bg-yellow-200">
                                {part}
                              </mark>
                            ) : (
                              part
                            )
                          )}
                      </span>
                    ) : (
                      subject
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
          {subjectError && (
            <p id="filter-subject-error" className="mt-1 text-xs text-status-error-text">
              {subjectError}
            </p>
          )}
        </div>

        {/* Content Filter (payload search) */}
        <div>
          <label htmlFor="filter-payload" className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-1.5">
            <SearchIcon className="w-4 h-4 text-content-muted" />
            Payload Search
          </label>
          <input
            id="filter-payload"
            type="text"
            value={localFilters.contentFilter}
            onChange={(e) => setLocalFilters({ ...localFilters, contentFilter: e.target.value })}
            placeholder={localFilters.contentRegex ? 'e.g., order-\\d+' : 'Search in message content...'}
            className="w-full px-3 py-2 text-sm border border-border-field rounded-md focus:ring-2 focus:ring-border-focus focus:border-border-focus"
          />
          <label className="mt-2 flex items-center gap-2 text-xs text-content-secondary">
            <Toggle
              checked={localFilters.contentRegex}
              onChange={(contentRegex) => setLocalFilters({ ...localFilters, contentRegex })}
              size="xs"
              label="Regular expression"
            />
            Regular expression
          </label>
          <p className="mt-1 text-xs text-content-muted">
            {localFilters.contentRegex
              ? 'RE2 syntax, matched as written; start with (?i) to ignore case.'
              : 'Ignores case. Looks in the decoded and the raw payload.'}{' '}
            {live ? 'Applies to the messages since the live view began.' : 'The server searches the whole stream.'}
          </p>
        </div>

        <div>
          <label htmlFor="filter-header" className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-1.5">
            Header
          </label>
          <input
            id="filter-header"
            type="text"
            value={localFilters.header}
            onChange={(e) => setLocalFilters({ ...localFilters, header: e.target.value })}
            placeholder="e.g., X-Trace or X-Trace=abc"
            aria-invalid={!!errors.header}
            aria-describedby="filter-header-help"
            className="w-full px-3 py-2 text-sm border border-border-field rounded-md focus:ring-2 focus:ring-border-focus focus:border-border-focus"
          />
          <FieldHelp id="filter-header-help" error={errors.header}>The name ignores case; a value must match exactly.</FieldHelp>
        </div>

        {!live && (
        <FieldErrors key={resets} onChange={setWrongFields}>
        {/* Start Sequence Filter */}
        <div>
          <label htmlFor="filter-start-sequence" className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-1.5">
            <svg className="w-4 h-4 text-content-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" />
            </svg>
            Start Sequence
          </label>
          <NumberField
            id="filter-start-sequence"
            optional
            min={1}
            max={Number.MAX_SAFE_INTEGER}
            value={localFilters.startSequence}
            onChange={(startSequence) => setLocalFilters({ ...localFilters, startSequence })}
            placeholder="e.g., 1000"
          />
        </div>

        <div>
          <label htmlFor="filter-stop-sequence" className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-1.5">
            Stop at Sequence
          </label>
          <NumberField
            id="filter-stop-sequence"
            optional
            min={1}
            max={Number.MAX_SAFE_INTEGER}
            value={localFilters.stopSequence}
            onChange={(stopSequence) => setLocalFilters({ ...localFilters, stopSequence })}
            placeholder="e.g., 500"
            aria-describedby="filter-stop-sequence-help"
          />
          <FieldHelp id="filter-stop-sequence-help" error={errors.stopSequence}>
            {newestFirst ? 'The search goes from new to old and ends here, at a smaller number.' : 'The search goes from old to new and ends here, at a larger number.'}
          </FieldHelp>
        </div>

        {/* Start Date Filter */}
        <div>
          <span className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-1.5">
            <svg className="w-4 h-4 text-content-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            Start Date & Time
          </span>
          <div className="flex gap-2">
            <div className="flex-1">
              <label htmlFor="filter-start-date" className="sr-only">Start date</label>
              <input
                id="filter-start-date"
                type="date"
                value={localFilters.startDate?.split('T')[0] ?? ''}
                onChange={(e) => {
                  const time = localFilters.startDate?.split('T')[1] || '00:00'
                  setLocalFilters({
                    ...localFilters,
                    startDate: e.target.value ? `${e.target.value}T${time}` : null,
                  })
                }}
                className="w-full px-3 py-2 text-sm border border-border-strong rounded-md focus:ring-2 focus:ring-border-focus focus:border-border-focus"
              />
            </div>
            <div className="w-24">
              <label htmlFor="filter-start-time" className="sr-only">Start time</label>
              <input
                id="filter-start-time"
                type="time"
                value={localFilters.startDate?.split('T')[1] ?? ''}
                onChange={(e) => {
                  const date = localFilters.startDate?.split('T')[0] || toLocalInput(new Date()).split('T')[0]
                  setLocalFilters({
                    ...localFilters,
                    startDate: e.target.value ? `${date}T${e.target.value}` : localFilters.startDate,
                  })
                }}
                className="w-full px-2 py-2 text-sm border border-border-strong rounded-md focus:ring-2 focus:ring-border-focus focus:border-border-focus"
              />
            </div>
          </div>
          {startError ? (
            <p role="alert" className="mt-1 text-xs text-status-error-text">{startError}</p>
          ) : (
            startNote && <p className="mt-1 text-xs text-status-warning-text">{startNote}</p>
          )}
          {/* Quick select buttons */}
          <div className="flex gap-1 mt-2">
            <button
              type="button"
              onClick={() => setLocalFilters({ ...localFilters, startDate: toLocalInput(new Date()) })}
              data-testid="jump-now"
              className="px-2 py-1 text-xs bg-accent-muted text-accent-text hover:bg-blue-200 rounded font-medium"
            >
              Now
            </button>
            <button
              type="button"
              onClick={() => setLocalFilters({ ...localFilters, startDate: minutesAgoLocal(60) })}
              className="px-2 py-1 text-xs bg-surface-tertiary hover:bg-surface-hover rounded"
            >
              1h ago
            </button>
            <button
              type="button"
              onClick={() => setLocalFilters({ ...localFilters, startDate: minutesAgoLocal(24 * 60) })}
              className="px-2 py-1 text-xs bg-surface-tertiary hover:bg-surface-hover rounded"
            >
              24h ago
            </button>
            <button
              type="button"
              onClick={() => setLocalFilters({ ...localFilters, startDate: minutesAgoLocal(7 * 24 * 60) })}
              className="px-2 py-1 text-xs bg-surface-tertiary hover:bg-surface-hover rounded"
            >
              7d ago
            </button>
            {localFilters.startDate && (
              <button
                type="button"
                onClick={() => setLocalFilters({ ...localFilters, startDate: null })}
                className="px-2 py-1 text-xs text-status-error-text hover:bg-status-error-bg rounded ml-auto"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="filter-stop-date" className="flex items-center gap-2 text-sm font-medium text-gray-700 mb-1.5">
            Stop at Date & Time
          </label>
          <DateTimeField
            id="filter-stop-date"
            value={localFilters.stopDate ?? ''}
            onChange={(stopDate) => setLocalFilters({ ...localFilters, stopDate: stopDate || null })}
          />
          <FieldHelp error={errors.stopDate}>
            {newestFirst ? 'Messages published before this minute are left out.' : 'Messages published after this minute are left out.'}
          </FieldHelp>
        </div>
        </FieldErrors>
        )}
      </div>

      {/* Actions */}
      <div className="shrink-0 px-4 py-3 border-t bg-surface-secondary flex items-center justify-between">
        <button
          type="button"
          onClick={handleReset}
          className="text-sm text-content-secondary hover:text-gray-800"
        >
          Reset
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-sm text-content-secondary hover:bg-surface-tertiary rounded-md"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={cannotApply}
            className="disabled:opacity-50 disabled:cursor-not-allowed px-3 py-1.5 text-sm bg-accent text-content-inverse hover:bg-accent-hover rounded-md"
          >
            Apply
          </button>
        </div>
      </div>
    </form>
  )
}
