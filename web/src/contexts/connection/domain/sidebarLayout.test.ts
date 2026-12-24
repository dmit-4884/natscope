import { describe, expect, it } from 'vitest'
import { applySidebarChange } from './sidebarLayout'

const layout = { pinned: ['P1', 'P2'], order: ['C', 'A'] }

describe('applySidebarChange', () => {
  it('pins below the other pins and takes the name out of the order', () => {
    expect(applySidebarChange(layout, { pin: 'A' })).toEqual({ pinned: ['P1', 'P2', 'A'], order: ['C'] })
    expect(applySidebarChange(layout, { pin: 'P1' })).toEqual(layout)
    expect(applySidebarChange(layout, { unpin: 'P1' })).toEqual({ pinned: ['P2'], order: ['C', 'A'] })
  })

  it('moves within a group and gives the names above a place', () => {
    expect(applySidebarChange(layout, { move: { name: 'P2', shown: ['P1', 'P2'] } }).pinned).toEqual(['P2', 'P1'])
    expect(applySidebarChange(layout, { move: { name: 'D', after: 'C', shown: ['C', 'A', 'B', 'D'] } }).order).toEqual(['C', 'D', 'A', 'B'])
  })

  it('leaves the list alone when the place is gone', () => {
    expect(applySidebarChange(layout, { move: { name: 'A', after: 'GONE', shown: ['C', 'A'] } })).toEqual(layout)
  })
})
