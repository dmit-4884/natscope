import { describe, expect, it } from 'vitest'
import {
  connectionIdOf,
  connectionPaths,
  isInSection,
  isSettingsPath,
  pathOnConnection,
  settingsPaths,
  settingsTabOf,
  streamNameOf,
} from './paths'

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
  it('carry the connection they were opened from', () => {
    expect(settingsPaths('c 1').connection('c2')).toBe('/c/c%201/settings/connections/c2/edit')
    expect(settingsPaths(null).root).toBe('/settings')
  })

  it('leaves an absent query out', () => {
    const paths = settingsPaths(null)
    expect(paths.mappings()).toBe('/settings/mappings')
    expect(paths.mappings('orders.>')).toBe('/settings/mappings?subject=orders.%3E')
    expect(paths.templates('t 1')).toBe('/settings/templates?edit=t%201')
  })
})

describe('reading a path', () => {
  it.each([
    ['/c/c1/streams/ORDERS/messages?msg=history-1', 'c1'],
    ['/c/a%20b', 'a b'],
    ['/c/%E0%A4%A/streams', '%E0%A4%A'],
    ['/c/', null],
    ['/consumers', null],
    ['/settings/connections/c2/edit', null],
    ['/c/c1/settings/connections/c2/edit', 'c1'],
  ])('finds the connection of %s', (path, id) => {
    expect(connectionIdOf(path)).toBe(id)
  })

  it('tells a section from a name that starts like it', () => {
    const { kvBuckets } = connectionPaths('c1')
    expect(isInSection('/c/c1/kv/config', kvBuckets)).toBe(true)
    expect(isInSection('/c/c1/streams/kvdata/messages', kvBuckets)).toBe(false)
    expect(isInSection('/c/c1/kvdata', kvBuckets)).toBe(false)
  })

  it.each([
    ['/settings', true, ''],
    ['/settings/proto/new', true, 'proto'],
    ['/c/c1/settings/mappings', true, 'mappings'],
    ['/settingsx', false, ''],
    ['/c/c1/streams/settings/config', false, ''],
  ])('knows whether %s is of the settings', (path, isSettings, tab) => {
    expect(isSettingsPath(path)).toBe(isSettings)
    expect(settingsTabOf(path)).toBe(tab)
  })

  it('keeps an encoded slash in the name of a stream', () => {
    expect(streamNameOf({ streamName: 'a/b' })).toBe('a%2Fb')
    expect(streamNameOf({})).toBeUndefined()
  })

  it('opens the page of a link on another connection', () => {
    expect(pathOnConnection('/c/gone/kv/config?x=1', 'c2')).toBe('/c/c2/kv/config?x=1')
    expect(pathOnConnection('/c/gone', 'c2')).toBe('/c/c2/streams')
  })
})
