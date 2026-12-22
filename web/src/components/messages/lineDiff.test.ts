import { describe, expect, it } from 'vitest'
import { lineDiff } from './lineDiff'

const lines = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix} ${i}\n`).join('')

describe('lineDiff', () => {
  it('pairs the lines of similar texts', () => {
    const { changes, coarse } = lineDiff('a\nb\nc\n', 'a\nx\nc\n')
    expect(coarse).toBe(false)
    expect(changes.map((c) => [c.value, !!c.added, !!c.removed])).toEqual([
      ['a\n', false, false],
      ['b\n', false, true],
      ['x\n', true, false],
      ['c\n', false, false],
    ])
  })

  it('ignores the comma a new last field adds to the line before it', () => {
    const { changes } = lineDiff('{\n  "a": 1\n}', '{\n  "a": 1,\n  "b": 2\n}', true)
    expect(changes.filter((c) => c.added || c.removed).map((c) => c.value)).toEqual(['  "b": 2\n'])
  })

  it('shows one block per side for huge texts with nothing in common but their ends', () => {
    const started = Date.now()
    const { changes, coarse } = lineDiff(`{\n${lines('left', 60_000)}}\n`, `{\n${lines('right', 60_000)}}\n`)

    expect(coarse).toBe(true)
    expect(changes.map((c) => [c.count, !!c.added, !!c.removed])).toEqual([
      [1, false, false],
      [60_000, false, true],
      [60_000, true, false],
      [1, false, false],
    ])
    expect(Date.now() - started).toBeLessThan(3_000)
  })
})
