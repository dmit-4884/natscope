import { useMemo, useRef, useState } from 'react'
import type { Change } from 'diff'
import { ChevronDownIcon, ChevronUpIcon } from '@/components/ui'
import { formatCount } from '@/utils/formatters'
import { plural } from '@/utils/plural'
import { WindowedRows, type WindowedRowsHandle } from '../common/WindowedRows'
import { diffRows, type DiffRow } from './diffRows'

export type DiffMode = 'unified' | 'side-by-side'

const ROW_HEIGHT_PX = 20

const BACKGROUND = { added: 'bg-status-success-light', removed: 'bg-status-error-light', unchanged: '' }
const SIGN = { added: '+', removed: '-', unchanged: '' }

function LineNumber({ value }: { value?: number }) {
  return (
    <div className="w-12 flex-shrink-0 px-2 py-0.5 text-right select-none text-content-tertiary bg-surface-secondary border-r border-border">
      {value ?? ''}
    </div>
  )
}

type Line = Exclude<DiffRow, { type: 'fold' }>

function LineText({ line, sign }: { line: Line; sign: string }) {
  return (
    <>
      <div className="w-5 flex-shrink-0 text-center py-0.5 select-none text-content-tertiary">{sign}</div>
      <div className="px-2 py-0.5 whitespace-pre flex-1 min-w-0 overflow-x-auto">{line.text}</div>
    </>
  )
}

/** One message in the side-by-side view; `lacks` is the change that is only in the other one. */
function Side({ line, number, lacks }: { line: Line; number?: number; lacks: 'added' | 'removed' }) {
  return (
    <div className={`flex min-w-0 text-xs font-mono ${line.type === lacks ? 'bg-surface-secondary' : BACKGROUND[line.type]}`}>
      <LineNumber value={number} />
      {line.type !== lacks && <LineText line={line} sign={SIGN[line.type]} />}
    </div>
  )
}

interface Props {
  changes: Change[]
  mode: DiffMode
  labelA: string
  labelB: string
  emptyText: string
}

export function DiffBody({ changes, mode, labelA, labelB, emptyText }: Props) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set())
  const { rows, differences } = useMemo(() => diffRows(changes, unfolded), [changes, unfolded])
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const list = useRef<WindowedRowsHandle>(null)
  const [at, setAt] = useState(0)

  if (differences.length === 0) return <div className="text-center py-8 text-content-tertiary text-sm">{emptyText}</div>

  const go = (to: number) => {
    setAt(to)
    list.current?.scrollToRow(differences[to])
  }
  const current = Math.min(at, differences.length - 1)

  const renderRow = (index: number) => {
    const row = rows[index]
    if (row.type === 'fold') {
      return (
        <button
          type="button"
          onClick={() => setUnfolded(new Set([...unfolded, row.id]))}
          className="block w-full bg-accent-light py-0.5 text-center text-xs text-accent-text hover:bg-accent-muted"
          data-testid="diff-fold"
        >
          Show {plural(row.count, 'unchanged line', undefined, formatCount)}
        </button>
      )
    }
    if (mode === 'side-by-side') {
      return (
        <div className="grid grid-cols-2 divide-x divide-border">
          <Side line={row} number={row.a} lacks="added" />
          <Side line={row} number={row.b} lacks="removed" />
        </div>
      )
    }
    return (
      <div className={`flex text-xs font-mono ${BACKGROUND[row.type]}`}>
        <LineNumber value={row.a} />
        <LineNumber value={row.b} />
        <LineText line={row} sign={SIGN[row.type]} />
      </div>
    )
  }

  const stepClass = 'rounded border border-border p-1 text-content-secondary hover:bg-surface-hover disabled:opacity-40'
  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-xs text-content-secondary" data-testid="diff-count">
        <span>
          {plural(differences.length, 'difference', undefined, formatCount)}
          {differences.length > 1 && `, at ${formatCount(current + 1)}`}
        </span>
        <button type="button" data-repeatable aria-label="Previous difference" disabled={current === 0} onClick={() => go(current - 1)} className={stepClass}>
          <ChevronUpIcon className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          data-repeatable
          aria-label="Next difference"
          disabled={current === differences.length - 1}
          onClick={() => go(current + 1)}
          className={stepClass}
        >
          <ChevronDownIcon className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="border rounded-lg overflow-hidden">
        <div ref={setScroller} tabIndex={0} role="region" aria-label="Differences" className="max-h-[50vh] overflow-auto">
          {mode === 'side-by-side' && (
            <div className="sticky top-0 z-10 grid grid-cols-2 text-2xs font-medium text-content-tertiary bg-surface-secondary border-b border-border">
              <div className="px-3 py-1 border-r border-border">{labelA}</div>
              <div className="px-3 py-1">{labelB}</div>
            </div>
          )}
          <WindowedRows count={rows.length} scroller={scroller} rowHeight={ROW_HEIGHT_PX} measured handle={list} renderRow={renderRow} />
        </div>
      </div>
    </div>
  )
}
