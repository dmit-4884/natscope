import { describe, it, expect } from 'vitest'
import { arrangeSection, dropIndex, moveChange } from './sectionArrangement'

const names = ['orders', 'Audit', 'events', 'billing', 'zeta']

describe('arrangeSection', () => {
  it('sorts by name when nothing is arranged', () => {
    expect(arrangeSection(names, { pinned: [], order: [] })).toEqual({
      pinned: [],
      rest: ['Audit', 'billing', 'events', 'orders', 'zeta'],
    })
  })

  it('puts pinned names first, then the manual order, then the rest by name', () => {
    expect(arrangeSection(names, { pinned: ['zeta', 'orders'], order: ['events', 'Audit'] })).toEqual({
      pinned: ['zeta', 'orders'],
      rest: ['events', 'Audit', 'billing'],
    })
  })

  it('skips names that no longer exist and names listed twice', () => {
    expect(arrangeSection(names, { pinned: ['gone', 'orders'], order: ['orders', 'gone', 'billing'] })).toEqual({
      pinned: ['orders'],
      rest: ['billing', 'Audit', 'events', 'zeta'],
    })
  })

  it('filters both groups by a case-insensitive substring', () => {
    expect(arrangeSection(names, { pinned: ['orders'], order: [] }, ' E ')).toEqual({
      pinned: ['orders'],
      rest: ['events', 'zeta'],
    })
  })
})

describe('moveChange', () => {
  it('names the place and the items down to the lower end of the move', () => {
    const items = ['a', 'b', 'c', 'd']
    expect(moveChange(items, 0, 2)).toEqual({ move: { name: 'a', after: 'c', shown: ['a', 'b', 'c'] } })
    expect(moveChange(items, 2, 1)).toEqual({ move: { name: 'c', after: 'a', shown: ['a', 'b', 'c'] } })
    expect(moveChange(items, 3, 0)).toEqual({ move: { name: 'd', after: undefined, shown: items } })
  })
})

describe('dropIndex', () => {
  it('turns a drop before or after a row into the final index', () => {
    expect(dropIndex(0, 2, false)).toBe(1)
    expect(dropIndex(0, 2, true)).toBe(2)
    expect(dropIndex(3, 1, false)).toBe(1)
    expect(dropIndex(3, 1, true)).toBe(2)
    expect(dropIndex(1, 1, true)).toBe(1)
  })
})
