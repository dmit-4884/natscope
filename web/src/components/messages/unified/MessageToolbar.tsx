import { Link } from 'react-router-dom'
import type { ViewMode } from '@/contexts/settings'
import { Dropdown, RefreshIcon, ClipboardIcon, DownloadIcon, StarIcon, StarSolidIcon } from '@/components/ui'
import Tooltip from '@/components/common/Tooltip'
import { plural } from '@/utils/plural'
import type { FilterValues } from '@/types/messages'
import { FEED_LIMITS, type FeedLimit } from '@/contexts/live'
import { formatCount } from '@/utils/formatters'
import { liveFilters } from '../searchQuery'
import FilterChips from '../FilterChips'
import AdvancedFilters from '../AdvancedFilters'
import { DisplayRateSelect } from './DisplayRateSelect'

interface Props {
  mode: ViewMode
  onModeChange: (mode: ViewMode) => void
  filters: FilterValues
  onFiltersChange: (filters: FilterValues) => void
  onRemoveFilter: (key: keyof FilterValues) => void
  onClearAllFilters: () => void
  showFiltersPanel: boolean
  onToggleFiltersPanel: () => void
  availableSubjects: string[]
  /** Undefined while nobody knows it. */
  messageCount: number | undefined

  // History-only
  limit: number
  onLimitChange: (limit: number) => void
  onRefetch: () => void
  isFetching: boolean

  // Realtime-only
  liveLimit: FeedLimit
  onLiveLimitChange: (limit: FeedLimit) => void
  isLive: boolean
  isPaused: boolean
  /** Messages that came during the pause. */
  waiting: number
  onTogglePause: () => void
  onClearLive: () => void
  displayRate: number
  preferredRate: number
  onDisplayRateChange: (rate: number) => void

  // Compare
  compareMode: boolean
  onToggleCompareMode: () => void

  onOpenExport: () => void

  bookmarkCount: number
  bookmarksHref: string
  /** The order of the list without a start time. */
  listDirection: 'forward' | 'backward'
}

export function MessageToolbar(props: Props) {
  const {
    mode,
    onModeChange,
    filters,
    onFiltersChange,
    onRemoveFilter,
    onClearAllFilters,
    showFiltersPanel,
    onToggleFiltersPanel,
    availableSubjects,
    messageCount,
    limit,
    onLimitChange,
    onRefetch,
    isFetching,
    liveLimit,
    onLiveLimitChange,
    isLive,
    isPaused,
    waiting,
    onTogglePause,
    onClearLive,
    displayRate,
    preferredRate,
    onDisplayRateChange,
    compareMode,
    onToggleCompareMode,
    onOpenExport,
    bookmarkCount,
    bookmarksHref,
    listDirection,
  } = props

  const applied = mode === 'realtime' ? liveFilters(filters) : filters
  const hasActiveFilters = !!(
    applied.subject ||
    applied.startSequence ||
    applied.startDate ||
    applied.contentFilter ||
    applied.header ||
    applied.stopSequence ||
    applied.stopDate
  )

  return (
    <div className="px-4 py-2 bg-surface-secondary border-b">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* Min-width keeps the counter visible; otherwise the right button row collapses the parent to ~0px. */}
        <div className="flex items-center gap-3 flex-1 min-w-[140px]">
          <div className="relative shrink-0">
            <Tooltip content="Filters">
              <button
                onClick={onToggleFiltersPanel}
                className={`p-2 rounded-md border transition-colors ${
                  showFiltersPanel || hasActiveFilters
                    ? 'bg-accent-light border-blue-200 text-accent'
                    : 'bg-surface-primary border-border-strong text-content-secondary hover:bg-surface-secondary'
                }`}
                aria-label="Filters"
                aria-expanded={showFiltersPanel}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z"
                  />
                </svg>
              </button>
            </Tooltip>
            {showFiltersPanel && (
              <AdvancedFilters
                filters={filters}
                live={mode === 'realtime'}
                listDirection={listDirection}
                availableSubjects={availableSubjects}
                onFiltersChange={onFiltersChange}
                onClose={onToggleFiltersPanel}
              />
            )}
          </div>

          <span className="text-sm text-content-secondary whitespace-nowrap shrink-0">{messageCount !== undefined && plural(messageCount, 'message')}</span>

          <div className="min-w-0 flex-1 overflow-hidden">
            <FilterChips filters={applied} onRemoveFilter={onRemoveFilter} onClearAll={onClearAllFilters} />
          </div>
        </div>

        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          {mode === 'history' && (
            <>
              <Dropdown
                size="sm"
                label="Messages at a time"
                value={String(limit)}
                onChange={(v) => onLimitChange(Number(v))}
                options={[
                  { value: '25', label: '25' },
                  { value: '50', label: '50' },
                  { value: '100', label: '100' },
                  { value: '250', label: '250' },
                  { value: '500', label: '500' },
                ]}
              />
              <Tooltip content="Refresh">
                <button
                  onClick={onRefetch}
                  disabled={isFetching}
                  className={`p-2 rounded-md transition-colors ${
                    isFetching ? 'text-content-muted bg-surface-tertiary' : 'text-accent hover:bg-accent-light'
                  }`}
                  aria-label="Refresh"
                >
                  <RefreshIcon className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
                </button>
              </Tooltip>
            </>
          )}

          {mode === 'realtime' && (
            <>
              <Dropdown
                size="sm"
                label="Keep last"
                value={String(liveLimit)}
                onChange={(v) => onLiveLimitChange(Number(v) as FeedLimit)}
                options={FEED_LIMITS.map((l) => ({ value: String(l), label: String(l) }))}
              />
              <button
                onClick={onTogglePause}
                disabled={!isLive && !isPaused}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1 disabled:opacity-50 ${
                  isPaused
                    ? 'bg-status-success-light text-green-700 hover:bg-green-200'
                    : 'bg-status-warning-light text-amber-700 hover:bg-amber-200'
                }`}
              >
                {isPaused ? (
                  <>
                    <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    Resume{waiting > 0 && ` (+${formatCount(waiting)})`}
                  </>
                ) : (
                  <>
                    <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M6 4h4v16H6zm8 0h4v16h-4z" />
                    </svg>
                    Pause
                  </>
                )}
              </button>
              <button
                onClick={onClearLive}
                className="px-3 py-1.5 text-xs font-medium text-content-secondary bg-surface-tertiary hover:bg-surface-hover rounded-md transition-colors"
              >
                Clear
              </button>
              <DisplayRateSelect value={displayRate} preferred={preferredRate} onChange={onDisplayRateChange} />
            </>
          )}

          {mode === 'history' && (
            <>
              <button
                onClick={onToggleCompareMode}
                aria-pressed={compareMode}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors flex items-center gap-1.5 ${
                  compareMode
                    ? 'bg-accent-light border-blue-200 text-accent'
                    : 'bg-surface-primary border-border-strong text-content-secondary hover:bg-surface-secondary'
                }`}
              >
                <ClipboardIcon className="w-3.5 h-3.5" />
                Diff
              </button>
              <button
                onClick={onOpenExport}
                className="px-2.5 py-1.5 text-xs font-medium rounded-md border bg-surface-primary border-border-strong text-content-secondary hover:bg-surface-secondary transition-colors flex items-center gap-1.5"
              >
                <DownloadIcon className="w-3.5 h-3.5" />
                Export
              </button>
              <Tooltip content="The bookmarks of this stream">
                <Link
                  to={bookmarksHref}
                  aria-label={`Bookmarks of this stream, ${bookmarkCount}`}
                  data-testid="stream-bookmarks"
                  className="px-2.5 py-1.5 text-xs font-medium rounded-md border bg-surface-primary border-border-strong text-content-secondary hover:bg-surface-secondary transition-colors flex items-center gap-1.5"
                >
                  {bookmarkCount > 0 ? <StarSolidIcon className="w-3.5 h-3.5 text-yellow-500" /> : <StarIcon className="w-3.5 h-3.5" />}
                  {bookmarkCount > 0 && bookmarkCount}
                </Link>
              </Tooltip>
            </>
          )}

          <div role="group" aria-label="View mode" className="flex rounded-md overflow-hidden border border-border-strong">
            <button
              onClick={() => onModeChange('realtime')}
              aria-pressed={mode === 'realtime'}
              className={`px-3 py-1.5 text-sm font-medium transition-colors flex items-center gap-1.5 ${
                mode === 'realtime' ? 'bg-accent text-content-inverse' : 'bg-surface-primary text-gray-700 hover:bg-surface-secondary'
              }`}
            >
              {mode === 'realtime' && isLive && (
                <>
                  <span aria-hidden="true" className="w-2 h-2 rounded-full bg-surface-primary animate-pulse" />
                  <span className="sr-only">Connected</span>
                </>
              )}
              Realtime
            </button>
            <button
              onClick={() => onModeChange('history')}
              aria-pressed={mode === 'history'}
              className={`px-3 py-1.5 text-sm font-medium transition-colors ${
                mode === 'history' ? 'bg-accent text-content-inverse' : 'bg-surface-primary text-gray-700 hover:bg-surface-secondary'
              }`}
            >
              History
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
