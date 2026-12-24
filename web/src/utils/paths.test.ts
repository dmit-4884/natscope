import { describe, expect, it } from 'vitest'
import { connectionIdOf, connectionPaths, isInSection, isSettingsPath, pathOnConnection, settingsPaths } from './paths'

describe('connectionPaths', () => {
  const paths = connectionPaths('c1')

  it('puts the connection into every page', () => {
    expect(paths.stream('A b/c')).toBe('/c/c1/streams/A%20b%2Fc/messages')
    expect(paths.stream('ORDERS', 'consumers', { consumer: 'a&b' })).toBe('/c/c1/streams/ORDERS/consumers?consumer=a%26b')
    expect(paths.stream('100%', 'config')).toBe('/c/c1/streams/100%25/config')
    expect(paths.service('orders')).toBe('/c/c1/services/orders')
  })

  it('keeps a bucket named "new" apart from the page that creates one', () => {
    expect(paths.kvBucket('config')).toBe('/c/c1/kv/config')
    expect(paths.kvBucket('new')).toBe('/c/c1/kv/new/view')
    expect(paths.objectBucket('new')).toBe('/c/c1/objects/new/view')
  })
})

describe('settingsPaths', () => {
  it('leaves an absent query out', () => {
    expect(settingsPaths.mappings()).toBe('/settings/mappings')
    expect(settingsPaths.mappings('orders.>')).toBe('/settings/mappings?subject=orders.%3E')
    expect(settingsPaths.templates('t 1')).toBe('/settings/templates?edit=t%201')
  })
})

describe('reading a path', () => {
  it.each([
    ['/c/c1/streams/ORDERS/messages?msg=history-1', 'c1'],
    ['/c/a%20b', 'a b'],
    ['/c/%E0%A4%A/streams', '%E0%A4%A'],
    ['/c/', null],
    ['/consumers', null],
    ['/settings/connections/c1/edit', null],
  ])('finds the connection of %s', (path, id) => {
    expect(connectionIdOf(path)).toBe(id)
  })

  it('tells a section from a name that starts like it', () => {
    const { kvBuckets } = connectionPaths('c1')
    expect(isInSection('/c/c1/kv/config', kvBuckets)).toBe(true)
    expect(isInSection('/c/c1/streams/kvdata/messages', kvBuckets)).toBe(false)
    expect(isInSection('/c/c1/kvdata', kvBuckets)).toBe(false)
    expect(isSettingsPath('/settings')).toBe(true)
    expect(isSettingsPath('/settingsx')).toBe(false)
  })

  it('opens the page of a link on another connection', () => {
    expect(pathOnConnection('/c/gone/kv/config?x=1', 'c2')).toBe('/c/c2/kv/config?x=1')
    expect(pathOnConnection('/c/gone', 'c2')).toBe('/c/c2/streams')
  })
})
