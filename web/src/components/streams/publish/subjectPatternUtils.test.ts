import { describe, it, expect } from 'vitest'
import {
  buildSubject,
  countWildcards,
  extractWildcardValues,
  streamPatternError,
  streamSubjectError,
} from './subjectPatternUtils'

describe('extractWildcardValues', () => {
  it('recovers single-star values', () => {
    expect(extractWildcardValues('orders.*.created', 'orders.eu.created')).toEqual(['eu'])
  })

  it('recovers multiple star values', () => {
    expect(extractWildcardValues('MARKETPLACE.BIDS.*.*', 'MARKETPLACE.BIDS.lot1.user2')).toEqual([
      'lot1',
      'user2',
    ])
  })

  it('captures the rest of the subject for >', () => {
    expect(extractWildcardValues('orders.>', 'orders.eu.west.created')).toEqual(['eu.west.created'])
  })

  it('mixes * and >', () => {
    expect(extractWildcardValues('orders.*.events.>', 'orders.eu.events.user.created')).toEqual([
      'eu',
      'user.created',
    ])
  })

  it('is the inverse of buildSubject', () => {
    const pattern = 'a.*.b.*'
    const values = ['x', 'y']
    expect(extractWildcardValues(pattern, buildSubject(pattern, values))).toEqual(values)
  })

  it('returns empty slots on static token mismatch', () => {
    const result = extractWildcardValues('orders.*.created', 'invoices.eu.created')
    expect(result).toHaveLength(countWildcards('orders.*.created'))
    expect(result).toEqual([''])
  })

  it('blanks remaining slots after a mid-pattern mismatch', () => {
    expect(extractWildcardValues('a.*.b.*', 'a.x.WRONG.y')).toEqual(['x', ''])
  })

  it('handles subject shorter than pattern', () => {
    expect(extractWildcardValues('a.*.*', 'a.x')).toEqual(['x', ''])
  })

  it('returns empty array for pattern without wildcards', () => {
    expect(extractWildcardValues('orders.created', 'orders.created')).toEqual([])
  })
})

describe('streamSubjectError', () => {
  it.each([
    ['orders.created', ['orders.created', 'orders.paid']],
    ['orders.custom.test', ['orders.>']],
    ['orders.custom', ['orders.*']],
    ['metrics.cpu', ['orders.>', 'metrics.*']],
  ])('takes %s on %j', (subject, taken) => {
    expect(streamSubjectError(subject, taken)).toBeNull()
  })

  it.each([
    ['events.created', ['orders.>']],
    ['orders', ['orders.>']],
    ['orders.a.b', ['orders.*']],
  ])('refuses %s on %j and says what the stream takes', (subject, taken) => {
    expect(streamSubjectError(subject, taken)).toBe(`This stream does not take ${subject}. It takes ${taken.join(', ')}`)
  })

  it('shortens a long list of subjects', () => {
    expect(streamSubjectError('x', ['a', 'b', 'c', 'd', 'e'])).toBe('This stream does not take x. It takes a, b, c and 2 more')
  })

  it('tells a stream without subjects, such as a mirror, from one that has not loaded', () => {
    expect(streamSubjectError('orders.new', [])).toContain('has no subjects of its own')
    expect(streamSubjectError('orders.new', undefined)).toBeNull()
  })
})

describe('streamPatternError', () => {
  it('lets a pattern through that some subject of the stream fits', () => {
    expect(streamPatternError('orders.*', ['orders.created'])).toBeNull()
    expect(streamPatternError('*.eu.>', ['orders.*.new'])).toBeNull()
  })

  it('refuses a pattern the stream has nothing in common with', () => {
    expect(streamPatternError('dr.>', ['dr2.>'])).toBe('This stream does not take dr.>. It takes dr2.>')
    expect(streamPatternError('dr.*.x', ['dr.*'])).not.toBeNull()
  })
})
