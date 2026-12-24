import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function memoryStorage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

async function openTab(session = memoryStorage()) {
  vi.stubGlobal('sessionStorage', session)
  vi.resetModules()
  return import('./tabPage')
}

describe('the page of a tab', () => {
  beforeEach(() => void vi.stubGlobal('localStorage', memoryStorage()))
  afterEach(() => void vi.unstubAllGlobals())

  it('survives a reload, whatever the other tabs open', async () => {
    const session = memoryStorage()
    ;(await openTab(session)).rememberTabPage('/c/dev/streams/ORDERS/messages?msg=history-1')
    ;(await openTab()).rememberTabPage('/c/prod/kv/config')

    const tab = await openTab(session)
    expect(tab.tabPage('dev')).toBe('/c/dev/streams/ORDERS/messages?msg=history-1')
    expect(tab.tabPage(null)).toBe('/c/dev/streams/ORDERS/messages?msg=history-1')
    expect(tab.lastConnectionId()).toBe('prod')
  })

  it('is of the connection in the address, not of the one another tab used last', async () => {
    ;(await openTab()).rememberTabPage('/c/prod/kv/config')

    const tab = await openTab()
    expect(tab.tabPage('dev')).toBe('/c/dev/streams')
    expect(tab.tabPage(null)).toBeNull()
  })

  it('is gone after a disconnect, which leaves the last connection of another tab alone', async () => {
    const tab = await openTab()
    tab.rememberTabPage('/c/dev/kv/config')
    tab.leaveConnection('dev')
    expect(tab.tabPage(null)).toBeNull()
    expect(tab.lastConnectionId()).toBeNull()

    tab.rememberTabPage('/c/dev/kv/config')
    ;(await openTab()).rememberTabPage('/c/prod/kv/config')
    tab.leaveConnection('dev')
    expect(tab.lastConnectionId()).toBe('prod')
  })
})
