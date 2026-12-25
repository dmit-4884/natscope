import { expect, it } from 'vitest'
import { toggled } from './toggled'

it('adds a missing item, removes a present one, and leaves the set as it was', () => {
  const set = new Set(['a'])
  expect([...toggled(set, 'b')]).toEqual(['a', 'b'])
  expect([...toggled(set, 'a')]).toEqual([])
  expect([...set]).toEqual(['a'])
})
