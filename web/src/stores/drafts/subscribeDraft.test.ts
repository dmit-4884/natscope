import { describe, it, expect } from 'vitest'
import { withRecentSubjects } from './subscribeDraft'

describe('withRecentSubjects', () => {
  it('puts the latest subjects first, without duplicates, capped', () => {
    const recent = ['a', 'b', 'c']
    expect(withRecentSubjects(recent, ['c', 'd'])).toEqual(['c', 'd', 'a', 'b'])
    expect(withRecentSubjects([], Array.from({ length: 20 }, (_, i) => `s${i}`))).toHaveLength(10)
  })
})
