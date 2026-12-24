import { describe, expect, it } from 'vitest'
import { diffRows } from './diffRows'
import { lineDiff } from './lineDiff'

const numbers = (count: number, change: Record<number, string> = {}) => Array.from({ length: count }, (_, i) => change[i] ?? `line ${i}`).join('\n')

describe('diffRows', () => {
  it('folds the long unchanged parts and says where each difference starts', () => {
    const { changes } = lineDiff(numbers(100), numbers(100, { 40: 'x', 41: 'y', 90: 'z' }))
    const { rows, differences } = diffRows(changes, new Set())
    expect(rows.flatMap((row) => (row.type === 'fold' ? [row.count] : []))).toEqual([37, 42, 6])
    expect(differences.map((at) => rows[at])).toEqual([
      { type: 'removed', text: 'line 40', a: 41 },
      { type: 'removed', text: 'line 90', a: 91 },
    ])
    expect(rows.at(-2)).toEqual({ type: 'unchanged', text: 'line 93', a: 94, b: 94 })
  })

  it('shows a part again once it is unfolded', () => {
    const { changes } = lineDiff(numbers(100), numbers(100, { 50: 'x' }))
    const fold = diffRows(changes, new Set()).rows[0]
    const { rows } = diffRows(changes, new Set([fold.type === 'fold' ? fold.id : -1]))
    expect(rows[0]).toEqual({ type: 'unchanged', text: 'line 0', a: 1, b: 1 })
  })
})
