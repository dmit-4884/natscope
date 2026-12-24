import { describe, it, expect } from 'vitest'
import { resolveMapping, rivalsOf, shadowOf } from './resolveMapping'

const c = (pattern: string, id: string, createdAt: number) => ({ pattern, id, createdAt })
const resolve = resolveMapping

describe('resolveMapping', () => {
  it('returns null when nothing matches', () => {
    expect(resolve('orders.created', [c('users.*', 'src', 1)])).toBeNull()
  })

  it('an exact literal match beats a wildcard match', () => {
    const exact = c('orders.created', 'src', 1)
    const wildcard = c('orders.*', 'src', 2)
    expect(resolve('orders.created', [wildcard, exact])).toBe(exact)
  })

  it('a more specific wildcard wins', () => {
    const star = c('orders.*', 'src', 1)
    const greater = c('orders.>', 'src', 2)
    expect(resolve('orders.created', [greater, star])).toBe(star)
  })

  it('the same wildcard pattern across two sources resolves to the oldest one, independent of input order', () => {
    const older = c('qa.ui.proto.*', 'qa-ui-local', 1000)
    const newer = c('qa.ui.proto.*', 'qa-ui-files-dup', 2000)

    expect(resolve('qa.ui.proto.dup2', [older, newer])).toBe(older)
    expect(resolve('qa.ui.proto.dup2', [newer, older])).toBe(older)
  })

  it('an identical exact pattern across two sources resolves to the oldest one', () => {
    const older = c('orders.created', 'src-a', 1000)
    const newer = c('orders.created', 'src-b', 2000)
    expect(resolve('orders.created', [older, newer])).toBe(older)
    expect(resolve('orders.created', [newer, older])).toBe(older)
  })

  it('equal-specificity wildcards tie-break lexicographically by pattern', () => {
    const starDotX = c('*.x', 'src', 1)
    const aDotStar = c('a.*', 'src', 1)
    expect(resolve('a.x', [aDotStar, starDotX])).toBe(starDotX)
    expect(resolve('a.x', [starDotX, aDotStar])).toBe(starDotX)
  })

  it('equal-specificity, equal-pattern ties break by the oldest createdAt', () => {
    const older = c('orders.*', 'src-a', 100)
    const newer = c('orders.*', 'src-b', 200)
    expect(resolve('orders.created', [newer, older])).toBe(older)
  })

  it('breaks a tie of the same pattern and time by id, as the server does', () => {
    const first = c('orders.created', 'id-1', 100)
    const second = c('orders.created', 'id-2', 100)
    expect(resolve('orders.created', [first, second])).toBe(first)
    expect(resolve('orders.created', [second, first])).toBe(first)

    const firstWild = c('orders.*', 'id-1', 100)
    const secondWild = c('orders.*', 'id-2', 100)
    expect(resolve('orders.created', [firstWild, secondWild])).toBe(firstWild)
    expect(resolve('orders.created', [secondWild, firstWild])).toBe(firstWild)
  })
})

describe('shadowOf', () => {
  it('names the older mapping of the same pattern', () => {
    const [older, newer] = [c('orders.>', 'a', 1), c('orders.>', 'b', 2)]
    expect(shadowOf(newer, [older, newer])).toBe(older)
    expect(shadowOf(older, [older, newer])).toBeNull()
  })
})

describe('rivalsOf', () => {
  it('lists the patterns of the same specificity that share subjects, and who wins', () => {
    const [eu, all, other] = [c('orders.*.eu', 'a', 1), c('orders.>', 'b', 1), c('refunds.*.eu', 'c', 1)]
    expect(rivalsOf(c('orders.new.*', 'd', 2), [eu, all, other])).toEqual([{ mapping: eu, wins: true }])
    expect(rivalsOf(eu, [c('orders.new.*', 'd', 2)])).toMatchObject([{ wins: false }])
  })
})
