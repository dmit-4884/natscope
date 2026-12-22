import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'nats_active_connection_id'
const loadTab = async () => {
  vi.resetModules()
  return import('./activeConnectionStorage')
}

function switchInAnotherTab(id: string | null) {
  if (id === null) localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, id)
  window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: id }))
}

describe('active connection of a tab', () => {
  beforeEach(() => {
    const stored = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('stays the same when another tab switches or disconnects', async () => {
    localStorage.setItem(KEY, 'prod')
    const tab = await loadTab()
    const onChange = vi.fn()
    tab.subscribeActiveConnection(onChange)
    expect(tab.getActiveConnectionId()).toBe('prod')

    switchInAnotherTab('dev')
    expect(tab.getActiveConnectionId()).toBe('prod')
    switchInAnotherTab(null)
    expect(tab.getActiveConnectionId()).toBe('prod')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('follows a switch made in the tab itself, and a new tab starts there', async () => {
    const tab = await loadTab()
    const onChange = vi.fn()
    tab.subscribeActiveConnection(onChange)

    tab.setActiveConnectionId('dev')

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(tab.getActiveConnectionId()).toBe('dev')
    expect((await loadTab()).getActiveConnectionId()).toBe('dev')
  })
})
