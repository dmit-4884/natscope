import { useState } from 'react'
import Tooltip from '@/components/common/Tooltip'
import { Button, CloseIcon, EyeOffIcon, PauseIcon, PlayIcon, SearchInput } from '@/components/ui'
import { matchSubject } from '@/shared/domain/subjectMatch'
import { formatCount } from '@/utils/formatters'
import type { FeedLimit, FeedState } from '@/contexts/live'
import { FeedSummary } from '../messages/unified/FeedSummary'
import { FeedOptions } from './FeedOptions'

const MAX_SUBJECT_CHIPS = 12

const chipClass = (active: boolean) =>
  `rounded-full px-2 py-0.5 text-xs transition-colors ${
    active ? 'bg-accent text-content-inverse' : 'bg-surface-tertiary text-content-secondary hover:bg-surface-hover'
  }`

interface Props {
  query: string
  onQueryChange: (query: string) => void
  live: FeedState
  /** How many of the listed messages the search leaves; null without a search. */
  matching: number | null
  subjectFilter: string | null
  onSubjectFilterChange: (subject: string | null) => void
  muted: string[]
  onMute: (subject: string) => void
  onUnmute: (subject: string) => void
  running: boolean
  onTogglePause: () => void
  onClear: () => void
  onLiveLimitChange: (limit: FeedLimit) => void
  displayRate: number
  preferredRate: number
  onDisplayRateChange: (rate: number) => void
}

export function SubscribeToolbar({
  query,
  onQueryChange,
  live,
  matching,
  subjectFilter,
  onSubjectFilterChange,
  muted,
  onMute,
  onUnmute,
  running,
  onTogglePause,
  onClear,
  onLiveLimitChange,
  displayRate,
  preferredRate,
  onDisplayRateChange,
}: Props) {
  const { paused, waiting, speed, subjectCounts } = live
  const [showAll, setShowAll] = useState(false)
  const subjects = Object.entries(subjectCounts).filter(([subject]) => !muted.some((pattern) => matchSubject(subject, pattern)))
  const visible = showAll ? subjects : subjects.slice(0, MAX_SUBJECT_CHIPS)
  const hidden = subjects.length - visible.length

  return (
    <div className="border-b bg-surface-secondary">
      <div className="px-4 py-2 flex flex-wrap items-center gap-2">
        <div className="min-w-0 basis-full sm:basis-auto sm:flex-1 sm:max-w-xs">
          <SearchInput value={query} onChange={onQueryChange} placeholder="Search received messages" size="sm" debounce={150} clearable />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {running && (
            <Tooltip content={paused ? 'Show the messages that arrived meanwhile' : 'Freeze the list; new messages wait until you resume'}>
              <Button
                size="sm"
                variant={paused ? 'primary' : 'secondary'}
                icon={paused ? <PlayIcon className="w-3 h-3" /> : <PauseIcon className="w-3 h-3" />}
                onClick={onTogglePause}
              >
                {paused ? `Resume${waiting > 0 ? ` (+${formatCount(waiting)})` : ''}` : 'Pause'}
              </Button>
            </Tooltip>
          )}
          <Tooltip content="Remove the received messages from the list">
            <Button size="sm" variant="ghost" onClick={onClear}>
              Clear
            </Button>
          </Tooltip>
          <FeedOptions
            liveLimit={live.limit}
            onLiveLimitChange={onLiveLimitChange}
            displayRate={displayRate} preferredRate={preferredRate}
            onDisplayRateChange={onDisplayRateChange}
          />
        </div>
      </div>
      <div
        className="max-h-20 overflow-y-auto px-4 pb-2 flex flex-wrap items-center gap-1.5"
        role={subjects.length > 1 ? 'group' : undefined}
        aria-label={subjects.length > 1 ? 'Filter by subject' : undefined}
      >
        <span className="mr-1 basis-full text-xs text-content-tertiary 2xl:basis-auto">
          <FeedSummary feed={live} />
          {speed && ` · ${formatCount(speed.messages < 10 ? Number(speed.messages.toFixed(1)) : Math.round(speed.messages))} msg/s`}
          {matching !== null && ` · ${formatCount(matching)} match`}
        </span>
        {subjects.length > 1 && (
          <>
            <button type="button" onClick={() => onSubjectFilterChange(null)} aria-pressed={subjectFilter === null} className={chipClass(subjectFilter === null)}>
              All
            </button>
            {visible.map(([subject, n]) => (
              <span key={subject} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => onSubjectFilterChange(subjectFilter === subject ? null : subject)}
                  aria-pressed={subjectFilter === subject}
                  className={`${chipClass(subjectFilter === subject)} inline-flex items-center gap-1.5 rounded-r-none pr-1.5`}
                >
                  <span className="break-all text-left font-mono">{subject}</span>
                  <span className="tabular-nums opacity-80">{formatCount(n)}</span>
                </button>
                <Tooltip content={`Hide ${subject} from the feed`}>
                  <button
                    type="button"
                    onClick={() => onMute(subject)}
                    aria-label={`Mute ${subject}`}
                    className={`${chipClass(subjectFilter === subject)} rounded-l-none pl-1 pr-1.5 py-1 opacity-60 hover:opacity-100 focus-visible:opacity-100`}
                  >
                    <EyeOffIcon className="w-3 h-3" />
                  </button>
                </Tooltip>
              </span>
            ))}
            {hidden > 0 && (
              <button type="button" onClick={() => setShowAll(true)} className="text-xs text-accent hover:text-accent-text">
                +{hidden} more
              </button>
            )}
            {showAll && subjects.length > MAX_SUBJECT_CHIPS && (
              <button type="button" onClick={() => setShowAll(false)} className="text-xs text-accent hover:text-accent-text">
                Show fewer
              </button>
            )}
          </>
        )}
      </div>
      {muted.length > 0 && (
        <div className="px-4 pb-2 flex flex-wrap items-center gap-1.5" data-testid="muted-subjects">
          <span className="text-xs text-content-tertiary">Muted:</span>
          {muted.map((subject) => (
            <span key={subject} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-content-secondary">
              <span className="font-mono">{subject}</span>
              <button
                type="button"
                onClick={() => onUnmute(subject)}
                aria-label={`Unmute ${subject}`}
                className="p-0.5 rounded hover:bg-surface-hover text-content-muted hover:text-content-secondary"
              >
                <CloseIcon className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
