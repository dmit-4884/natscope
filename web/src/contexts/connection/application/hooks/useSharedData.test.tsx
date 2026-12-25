import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { QueryClientProvider, focusManager } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { createTestQueryClient } from '@/test/utils'

/** BroadcastChannel as the browser has it: a message reaches every channel but the one it was posted on. */
class FakeChannel {
  static open: FakeChannel[] = []
  private listeners = new Set<(event: MessageEvent) => void>()
  constructor() {
    FakeChannel.open.push(this)
  }
  addEventListener(_type: string, listener: (event: MessageEvent) => void) {
    this.listeners.add(listener)
  }
  removeEventListener(_type: string, listener: (event: MessageEvent) => void) {
    this.listeners.delete(listener)
  }
  postMessage(data: unknown) {
    for (const channel of FakeChannel.open) {
      if (channel !== this) channel.listeners.forEach((listener) => listener({ data } as MessageEvent))
    }
  }
}

/** A tab of its own: another copy of the modules, with the queries it has read. */
async function openTab(queries: Record<string, unknown[]>) {
  vi.resetModules()
  const { sharedDataChanged } = await import('@/hooks/sharedData')
  const { connectionMoved } = await import('../connectionData')
  const { useSharedData } = await import('./useSharedData')
  const client = createTestQueryClient({ staleTime: Infinity })
  for (const key of Object.values(queries)) client.setQueryData(key, key[0] === 'connections' ? [{ id: 'c1' }] : 'read')
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  renderHook(() => useSharedData(), { wrapper })
  const stale = () => Object.keys(queries).filter((name) => client.getQueryState(queries[name])?.isInvalidated)
  return { client, stale, sharedDataChanged, connectionMoved }
}

const queries = {
  connections: ['connections'],
  layout: ['connections', 'sidebarLayout', 'c1'],
  settings: ['settings', 'current'],
  mappings: ['mappings', 'list'],
  templates: ['templates'],
  sources: ['protoSources', 'sources'],
  refs: ['protoSources', 'refs', 's1'],
  messages: ['conn', 'c1', 'messages', 'ORDERS'],
  streams: ['conn', 'c1', 'streams', 'names'],
}

describe('data shared by the tabs', () => {
  beforeEach(() => {
    FakeChannel.open = []
    vi.stubGlobal('BroadcastChannel', FakeChannel)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    focusManager.setFocused(undefined)
  })

  it('is read again in every tab after a change in one of them', async () => {
    const [a, b] = [await openTab(queries), await openTab(queries)]

    act(() => a.sharedDataChanged(a.client, 'connections'))
    expect(a.stale()).toEqual(['connections', 'layout'])
    expect(b.stale()).toEqual(['connections', 'layout'])
  })

  it('takes the decoded messages along when the mappings change', async () => {
    const [a, b] = [await openTab(queries), await openTab(queries)]

    act(() => a.sharedDataChanged(a.client, 'mappings'))
    expect(b.stale()).toEqual(['mappings', 'messages'])
  })

  it('forgets in every tab what was read through a connection that leads elsewhere now', async () => {
    const [a, b] = [await openTab(queries), await openTab(queries)]

    act(() => a.connectionMoved(a.client, 'c1'))
    expect(b.client.getQueryData(queries.streams)).toBeUndefined()
    expect(b.client.getQueryData(queries.templates)).toBe('read')
  })

  it('is read again when the user returns to the tab, but for the sources, which useSourceChanges follows', async () => {
    const tab = await openTab(queries)
    act(() => focusManager.setFocused(false))
    expect(tab.stale()).toEqual([])

    // The manager under test belongs to the copy of react-query the tab uses.
    const { focusManager: ofTab } = await import('@tanstack/react-query')
    act(() => {
      ofTab.setFocused(false)
      ofTab.setFocused(true)
    })
    expect(tab.stale()).toEqual(['connections', 'layout', 'settings', 'mappings', 'templates'])
  })

  it('works in a browser that forbids the channel', async () => {
    vi.stubGlobal('BroadcastChannel', class {
      constructor() {
        throw new DOMException('denied', 'SecurityError')
      }
    })
    const tab = await openTab(queries)
    act(() => tab.sharedDataChanged(tab.client, 'templates'))
    expect(tab.stale()).toEqual(['templates'])
  })
})
