import { memo, useState } from 'react'
import { validateSubject } from '@/shared/domain/subjectRules'
import { SubjectAutocomplete } from '@/components/common/SubjectAutocomplete'
import Tooltip from '@/components/common/Tooltip'
import { Button, CloseIcon, LockClosedIcon, PlayIcon, StopIcon } from '@/components/ui'
import { SUBJECT_PRESETS } from './subscribeUtils'

const MAX_SUBJECTS = 100
const MAX_STREAM_PICKS = 6
const INPUT_ID = 'subscribe-subject'
const ERROR_ID = 'subscribe-subject-error'
const HINT_ID = 'subscribe-subject-hint'

interface QuickPick {
  subject: string
  label?: string
}

function QuickPicks({ title, picks, onPick }: { title: string; picks: QuickPick[]; onPick: (subject: string) => void }) {
  if (picks.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={title}>
      <span className="text-xs text-content-tertiary">{title}:</span>
      {picks.map(({ subject, label }) => (
        <Tooltip key={subject} content={label ? subject : `Subscribe to ${subject}`}>
          <button
            type="button"
            onClick={() => onPick(subject)}
            className="max-w-full break-all rounded-full border border-border px-2.5 py-1 text-left text-xs text-content-secondary transition-colors hover:border-accent hover:bg-accent-light hover:text-accent-text"
          >
            {label ?? <span className="font-mono">{subject}</span>}
          </button>
        </Tooltip>
      ))}
    </div>
  )
}

interface Props {
  subjects: string[]
  onSubjectsChange: (subjects: string[]) => void
  deniedSubjects: string[]
  suggestions: string[]
  recentSubjects: string[]
  streamSubjects: string[]
  running: boolean
  onStart: (subjects: string[]) => void
  onStop: () => void
  showQuickAdd: boolean
}

export const SubjectBar = memo(function SubjectBar({
  subjects,
  onSubjectsChange,
  deniedSubjects,
  suggestions,
  recentSubjects,
  streamSubjects,
  running,
  onStart,
  onStop,
  showQuickAdd,
}: Props) {
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)

  const withInput = (): string[] | null => {
    const subject = input.trim()
    if (!subject) return subjects
    const problem = validateSubject(subject)
      ?? (subjects.length >= MAX_SUBJECTS ? `Up to ${MAX_SUBJECTS} subjects at once` : null)
    if (problem) {
      setError(problem)
      return null
    }
    setError(null)
    setInput('')
    return subjects.includes(subject) ? subjects : [...subjects, subject]
  }

  const listen = (next: string[]) => {
    if (next !== subjects) onSubjectsChange(next)
    if (!running) onStart(next)
  }

  const remove = (subject: string) => {
    const next = subjects.filter((s) => s !== subject)
    onSubjectsChange(next)
    if (next.length === 0 && running) onStop()
  }

  const subscribe = () => {
    const next = withInput()
    if (!next) return
    if (next.length === 0) {
      setError('Add a subject to subscribe to')
      return
    }
    listen(next)
  }

  const pick = (subject: string) => {
    setError(null)
    listen(subjects.includes(subject) ? subjects : [...subjects, subject])
  }

  const unused = (picks: QuickPick[]) => picks.filter((p) => !subjects.includes(p.subject))
  const presets = unused(SUBJECT_PRESETS.map((p) => ({ ...p })))
  const known = new Set<string>(SUBJECT_PRESETS.map((p) => p.subject))
  const recent = unused(recentSubjects.filter((s) => !known.has(s)).map((subject) => ({ subject })))
  const fromStreams = unused(
    streamSubjects.filter((s) => !known.has(s) && !recentSubjects.includes(s)).map((subject) => ({ subject })),
  ).slice(0, MAX_STREAM_PICKS)

  return (
    <div className="mt-3">
      <label htmlFor={INPUT_ID} className="block text-sm font-medium text-gray-700 mb-1">
        Subjects
      </label>
      <div className="flex items-start gap-2">
        <div
          className={`flex-1 min-w-0 flex flex-wrap items-center gap-1.5 rounded-md border bg-surface-primary px-2 py-1.5 focus-within:ring-1 ${
            error ? 'border-status-error-border focus-within:ring-status-error-border' : 'border-border-field focus-within:border-border-focus focus-within:ring-border-focus'
          }`}
          data-testid="subject-chips"
        >
          {subjects.map((subject) => {
            const denied = deniedSubjects.includes(subject)
            return (
              <span
                key={subject}
                data-testid="subject-chip"
                data-denied={denied || undefined}
                className={`inline-flex items-center gap-1 rounded-md border pl-2 pr-1 py-0.5 text-xs ${
                  denied
                    ? 'border-status-warning-border bg-status-warning-bg text-status-warning-text'
                    : 'border-border bg-surface-tertiary text-content-primary'
                }`}
              >
                {denied && <LockClosedIcon className="w-3 h-3 shrink-0" />}
                <span className="break-all font-mono">{subject}</span>
                {denied && (
                  <Tooltip content="The server refused this subscription for your NATS user">
                    <span className="font-medium">· no permission</span>
                  </Tooltip>
                )}
                <button
                  type="button"
                  onClick={() => remove(subject)}
                  aria-label={`Remove ${subject}`}
                  className="ml-0.5 p-0.5 rounded hover:bg-surface-hover text-content-muted hover:text-content-secondary"
                >
                  <CloseIcon className="w-3 h-3" />
                </button>
              </span>
            )
          })}
          <div
            className="flex-1 min-w-[7rem]"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.defaultPrevented) {
                e.preventDefault()
                if (input.trim() || !running) subscribe()
              } else if (e.key === 'Backspace' && !input && subjects.length > 0) {
                remove(subjects[subjects.length - 1])
              }
            }}
          >
            <SubjectAutocomplete
              inputId={INPUT_ID}
              value={input}
              onChange={(v) => {
                setInput(v)
                if (error) setError(null)
              }}
              options={suggestions.filter((s) => !subjects.includes(s))}
              placeholder={subjects.length === 0 ? 'orders.>' : 'Add another subject'}
              invalid={!!error}
              describedBy={error ? ERROR_ID : subjects.length === 0 ? HINT_ID : undefined}
              className="w-full border-0 bg-transparent px-1 py-0.5 text-sm font-mono focus:outline-none focus:ring-0"
            />
          </div>
        </div>
        {running ? (
          <Tooltip content="End the subscription; the received messages stay">
            <Button variant="secondary" icon={<StopIcon className="w-3.5 h-3.5" />} onClick={onStop}>
              Stop
            </Button>
          </Tooltip>
        ) : (
          <Button icon={<PlayIcon className="w-3.5 h-3.5" />} onClick={subscribe}>
            Subscribe
          </Button>
        )}
      </div>
      {error && (
        <p id={ERROR_ID} className="mt-1 text-xs text-status-error-text" data-testid="subject-error">
          {error}
        </p>
      )}
      {!error && subjects.length === 0 && (
        <p id={HINT_ID} className="mt-1 text-xs text-content-tertiary">
          Press Enter to start listening. <code>*</code> stands for one part of a subject, <code>&gt;</code> for everything after it.
        </p>
      )}
      {showQuickAdd && (
        <div className="mt-2 space-y-1.5">
          <QuickPicks title="Recent" picks={recent} onPick={pick} />
          <QuickPicks title="From your streams" picks={fromStreams} onPick={pick} />
          <QuickPicks title="Everything and system events" picks={presets} onPick={pick} />
        </div>
      )}
    </div>
  )
})
