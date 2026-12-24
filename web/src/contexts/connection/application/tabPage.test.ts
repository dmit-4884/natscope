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
    expect(tab.tabPage()).toBe('/c/dev/streams/ORDERS/messages?msg=history-1')
    expect(tab.lastConnectionId()).toBe('prod')
  })

  it('starts from the last connection in a new tab and stays there', async () => {
    ;(await openTab()).rememberTabPage('/c/dev/kv/config')
    const session = memoryStorage()
    const tab = await openTab(session)
    expect(tab.tabPage()).toBe('/c/dev/streams')

    ;(await openTab()).rememberTabPage('/c/prod/kv/config')
    expect((await openTab(session)).tabPage()).toBe('/c/dev/streams')
  })

  it('is gone after a disconnect', async () => {
    const tab = await openTab()
    tab.rememberTabPage('/c/dev/kv/config')
    tab.forgetLastConnection()
    expect(tab.tabPage()).toBeNull()
    expect(tab.lastConnectionId()).toBeNull()
  })
})
