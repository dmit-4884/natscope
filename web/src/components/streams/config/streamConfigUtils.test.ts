import { describe, it, expect } from 'vitest'
import type { ReplicaInfo } from '@/types/nats'
import {
  validateStreamName,
  validateSubject,
  isMirrorConfigured,
  normalizeSubjects,
  replicaState,
} from './streamConfigUtils'

describe('replicaState', () => {
  const replica = (over: Partial<ReplicaInfo> = {}): ReplicaInfo => ({
    name: 'hub-1',
    current: true,
    offline: false,
    active: 170_000_000,
    lag: 0,
    ...over,
  })

  it('reports a current replica as in sync', () => {
    expect(replicaState(replica())).toEqual({ variant: 'success', label: undefined, detail: 'In sync with the leader' })
  })

  it('reports how far a lagging replica is behind', () => {
    expect(replicaState(replica({ current: false, lag: 1234 }))).toEqual({
      variant: 'warning',
      label: '1.2K behind',
      detail: '1234 operations behind the leader',
    })
  })

  it('says a replica is catching up when the server reports no lag', () => {
    expect(replicaState(replica({ current: false }))).toEqual({
      variant: 'warning',
      label: 'catching up',
      detail: 'Catching up with the leader',
    })
  })

  it('reports an offline replica with the time it was last seen', () => {
    expect(replicaState(replica({ current: false, offline: true, active: 34_710_171_151_042 }))).toEqual({
      variant: 'error',
      label: 'offline',
      detail: 'Offline, last seen 9h 38m ago',
    })
  })

  it('reports an offline replica that was never seen', () => {
    expect(replicaState(replica({ current: false, offline: true, active: 0 }))).toEqual({
      variant: 'error',
      label: 'offline',
      detail: 'Offline',
    })
  })
})

describe('isMirrorConfigured', () => {
  it('is false without a mirror or with a blank mirror name', () => {
    expect(isMirrorConfigured({})).toBe(false)
    expect(isMirrorConfigured({ mirror: { name: '' } })).toBe(false)
    expect(isMirrorConfigured({ mirror: { name: '   ' } })).toBe(false)
  })

  it('is true once the mirror names a source stream', () => {
    expect(isMirrorConfigured({ mirror: { name: 'SOURCE' } })).toBe(true)
  })
})

describe('normalizeSubjects', () => {
  it('trims and drops blank rows', () => {
    expect(normalizeSubjects([' orders.> ', '', '   '])).toEqual(['orders.>'])
    expect(normalizeSubjects(undefined)).toEqual([])
  })
})

describe('validateStreamName', () => {
  it.each(['ORDERS', 'my-stream_v2', '_internal', 'orders2026'])('accepts %j', (name) => {
    expect(validateStreamName(name)).toBeUndefined()
  })

  it.each(['A3 bad name', 'a.b', 'a*b', 'a>b', 'a/b', 'a\\b', 'tab\tname'])('refuses %j and names the offending characters', (name) => {
    expect(validateStreamName(name)).toMatch(/spaces/)
  })

  it('says nothing about an empty name, the submit reason covers it', () => {
    expect(validateStreamName('')).toBeUndefined()
  })
})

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
