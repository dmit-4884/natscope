import { describe, it, expect } from 'vitest'
import { validateLiteralSubject, validateSubject } from './subjectRules'

describe('validateSubject', () => {
  it.each(['orders.>', 'orders.*.new', '>', 'a', '$KV.bucket.>'])('accepts %j', (subject) => {
    expect(validateSubject(subject)).toBeUndefined()
  })

  it.each([
    ['a..x', /empty/i],
    ['.a', /empty/i],
    ['a.', /empty/i],
    ['a b', /spaces/i],
    ['a.>.b', /last/i],
    ['a.b*', /whole/i],
  ])('refuses %j', (subject, message) => {
    expect(validateSubject(subject)).toMatch(message)
  })
})

describe('both rules', () => {
  it.each([
    ['orders created', 'A subject cannot contain spaces.'],
    ['orders.\u0001', 'A subject cannot contain control characters.'],
    ['orders.\u007f', 'A subject cannot contain control characters.'],
    ['orders..x', 'A subject cannot have empty parts (leading, trailing or doubled dots).'],
    ['orders.', 'A subject cannot have empty parts (leading, trailing or doubled dots).'],
  ])('reject %j', (subject, problem) => {
    expect(validateSubject(subject)).toBe(problem)
    expect(validateLiteralSubject(subject)).toBe(problem)
  })

  it('leave an empty field alone', () => {
    expect(validateSubject(' ')).toBeUndefined()
    expect(validateLiteralSubject('')).toBeUndefined()
  })
})

describe('validateLiteralSubject', () => {
  it.each(['svc.echo', '$SRV.PING', '$JS.API.INFO', 'orders.{{uuid}}'])('accepts %j', (subject) => {
    expect(validateLiteralSubject(subject)).toBeUndefined()
  })

  it.each(['svc.*', 'svc.>', '*', '>'])('rejects %j', (subject) => {
    expect(validateLiteralSubject(subject)).toBe('Enter a literal subject, without * or > wildcards.')
  })
})
