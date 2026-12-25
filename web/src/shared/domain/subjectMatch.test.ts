import { describe, it, expect } from 'vitest'
import { coversSubject, matchSubject, subjectPattern } from './subjectMatch'

describe('coversSubject', () => {
  it.each([
    ['>', 'orders.>'],
    ['orders.>', 'orders.>'],
    ['orders.>', 'orders.*.paid'],
    ['orders.*', 'orders.eu'],
    ['orders.*', 'orders.*'],
    ['orders.eu', 'orders.eu'],
  ])('%s takes every subject of %s', (filter, pattern) => {
    expect(coversSubject(filter, pattern)).toBe(true)
  })

  it.each([
    ['orders.*', 'orders.>'],
    ['orders.eu', 'orders.*'],
    ['orders.eu', 'orders.>'],
    ['orders.*.paid', 'orders.>'],
    ['orders.>', 'orders'],
    ['payments.>', 'orders.>'],
    ['orders.*', 'orders.eu.paid'],
  ])('%s misses some subjects of %s', (filter, pattern) => {
    expect(coversSubject(filter, pattern)).toBe(false)
  })
})

describe('matchSubject', () => {
  it.each([
    ['orders.created', 'orders.created', true],
    ['orders.created', 'orders.*', true],
    ['orders.created.123', 'orders.*', false],
    ['orders.created.123', 'orders.>', true],
    ['orders.created', 'orders.>', true],
    ['users.login', 'orders.*', false],
    ['orders.created.123', 'orders.*.*', true],
    ['orders', 'orders.created', false],
  ])('%s in %s: %s', (subject, pattern, matches) => {
    expect(matchSubject(subject, pattern)).toBe(matches)
  })
})

describe('subjectPattern', () => {
  it.each([
    ['orders.550e8400-e29b-41d4-a716-446655440000.created', 'orders.*.created'],
    ['users.profile.12345', 'users.profile.*'],
    ['orders.created', 'orders.created'],
    ['orders.12345.created', 'orders.*.created'],
    ['device.a1b2c3d4e5.state', 'device.*.state'],
    ['v1.eu2.ipv4.orders', 'v1.eu2.ipv4.orders'],
  ])('makes %s into %s', (subject, pattern) => {
    expect(subjectPattern(subject)).toBe(pattern)
  })
})
