import type { Change } from 'diff'

interface DiffLine {
  type: 'added' | 'removed' | 'unchanged'
  text: string
  /** Its number in the first and in the second message. */
  a?: number
  b?: number
}

/** Unchanged lines left out of the view. */
interface Fold {
  type: 'fold'
  id: number
  count: number
}

export type DiffRow = DiffLine | Fold

/** Unchanged lines shown on each side of a difference. */
const CONTEXT = 3

const linesOf = (text: string) => (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n')

/**
 * The lines of a comparison with the long unchanged parts folded, except those in `unfolded`, and the row each difference
 * starts at. A removed block and the added one after it are one difference.
 */
export function diffRows(changes: Change[], unfolded: ReadonlySet<number>): { rows: DiffRow[]; differences: number[] } {
  const rows: DiffRow[] = []
  const differences: number[] = []
  let a = 1
  let b = 1
  let inDifference = false

  changes.forEach((change, index) => {
    const lines = linesOf(change.value)
    if (change.added || change.removed) {
      if (!inDifference) differences.push(rows.length)
      inDifference = true
      for (const text of lines) rows.push(change.removed ? { type: 'removed', text, a: a++ } : { type: 'added', text, b: b++ })
      return
    }
    inDifference = false
    const before = index === 0 ? 0 : CONTEXT
    const after = index === changes.length - 1 ? 0 : CONTEXT
    const hidden = lines.length - before - after
    const folds = hidden > 1 && !unfolded.has(index)
    lines.forEach((text, i) => {
      const line: DiffLine = { type: 'unchanged', text, a: a++, b: b++ }
      if (!folds || i < before || i >= before + hidden) rows.push(line)
      else if (i === before) rows.push({ type: 'fold', id: index, count: hidden })
    })
  })
  return { rows, differences }
}
