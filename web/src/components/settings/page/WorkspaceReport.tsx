import { useState } from 'react'
import type { Note, SectionReport } from '@/api/workspace'

/** How many entries a list shows before the rest folds away. */
const SHOWN = 8

const LINES = {
  added: { will: 'New', did: 'Added', tone: 'text-green-700' },
  changed: { will: 'Updated from the file', did: 'Updated', tone: 'text-accent-text' },
  deleted: { will: 'Deleted', did: 'Deleted', tone: 'text-red-700' },
  unchanged: { will: 'Same already', did: 'Same already', tone: 'text-content-muted' },
} as const

function More({ rest, onShow }: { rest: number; onShow: () => void }) {
  return (
    <button type="button" className="text-accent-text hover:underline" onClick={onShow}>
      {rest} more
    </button>
  )
}

export function NameList({ names }: { names: string[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? names : names.slice(0, SHOWN)
  return (
    <span className="break-words">
      {shown.join(', ')}
      {shown.length < names.length && <>, <More rest={names.length - shown.length} onShow={() => setAll(true)} /></>}
    </span>
  )
}

function Notes({ notes, tone, label }: { notes: Note[]; tone: string; label?: string }) {
  const [all, setAll] = useState(false)
  if (notes.length === 0) return null
  const shown = all ? notes : notes.slice(0, SHOWN)
  return (
    <ul className={`mt-1 space-y-0.5 break-words ${tone}`}>
      {shown.map(({ item, text }, i) => (
        <li key={i}>
          {label && `${label}: `}
          {item && <span className="font-medium">{item}: </span>}
          {text}
        </li>
      ))}
      {shown.length < notes.length && <li><More rest={notes.length - shown.length} onShow={() => setAll(true)} /></li>}
    </ul>
  )
}

/** What an import does to one section, or did once it is `done`, entry by entry. */
export function WorkspaceReport({ report, done = false }: { report: SectionReport; done?: boolean }) {
  if (report.unknown) {
    return <p className="text-xs text-amber-700">This natscope does not know the section, so it stays out. Update natscope to import it.</p>
  }
  const lines = (['added', 'changed', 'deleted', 'unchanged'] as const).filter((kind) => report[kind].length > 0)
  const empty = lines.length + report.skipped.length + report.problems.length === 0
  return (
    <div className="text-xs">
      {empty && <p className="text-content-muted">Nothing in the file.</p>}
      {lines.map((kind) => (
        <p key={kind} data-testid={`import-report-${report.key}-${kind}`}>
          <span className={`font-medium ${LINES[kind].tone}`}>
            {done ? LINES[kind].did : LINES[kind].will} ({report[kind].length}):
          </span>{' '}
          <NameList names={report[kind]} />
        </p>
      ))}
      <Notes notes={report.skipped} tone="text-status-warning-text" label="Left out" />
      <Notes notes={report.warnings} tone="text-status-warning-text" />
      <Notes notes={report.unfinished} tone="text-status-error-text" label="Not finished" />
      <Notes notes={report.problems} tone="text-status-error-text" label="Cannot be imported" />
    </div>
  )
}
