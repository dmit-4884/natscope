import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

/** A browser storage with room for `limit` characters. */
function memoryStorage(limit = Infinity): Storage {
  const items = new Map<string, string>()
  return {
    get length() {
      return items.size
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
    setItem: (key, value) => {
      const used = [...items].reduce((sum, [k, v]) => (k === key ? sum : sum + v.length), 0)
      if (used + value.length > limit) throw new DOMException('exceeded the quota', 'QuotaExceededError')
      items.set(key, value)
    },
  }
}

/** The module as a new tab, or a reloaded one with its own `sessionStorage`, runs it. */
async function openTab(session: Storage) {
  vi.stubGlobal('sessionStorage', session)
  vi.resetModules()
  const module = await import('./draftStore')
  const { z } = await import('zod')
  const store = (options: { tabOnly?: boolean } = {}) =>
    module.createDraftStore({
      name: 'test',
      empty: { text: '', size: 1 },
      schema: z.object({ text: z.string(), size: z.number() }),
      shrink: (value) => ({ ...value, text: 'cut' }),
      ...options,
    })
  return { ...module, store }
}

const events = { connectionId: 'c1', streamName: 'EVENTS' }
const texts = { connectionId: 'c1', streamName: 'TEXTS' }

describe('draft store', () => {
  let shared: Storage

  beforeEach(() => {
    shared = memoryStorage()
    vi.stubGlobal('localStorage', shared)
    // An edit is known by its time, and nobody types in two tabs within a millisecond, as a test can.
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => ++now)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('gives a new tab the draft saved last, and each tab its own after a reload', async () => {
    const [sessionA, sessionB] = [memoryStorage(), memoryStorage()]
    const a = (await openTab(sessionA)).store()
    a.patch(events, { text: 'one-A' })
    const b = (await openTab(sessionB)).store()
    expect(b.get(events).text).toBe('one-A')
    b.patch(events, { text: 'two-B' })

    expect((await openTab(sessionA)).store().get(events).text).toBe('one-A')
    expect((await openTab(sessionB)).store().get(events).text).toBe('two-B')
    expect((await openTab(memoryStorage())).store().get(events).text).toBe('two-B')
  })

  it('does not bring back in a reloaded tab what the tab discarded', async () => {
    const [sessionA, sessionB] = [memoryStorage(), memoryStorage()]
    const a = (await openTab(sessionA)).store()
    a.patch(events, { text: 'edit' })
    a.clear(events)
    ;(await openTab(sessionB)).store().patch(events, { text: 'edit of B' })

    expect((await openTab(sessionA)).store().get(events).text).toBe('')
  })

  it('keeps the drafts of connections apart', async () => {
    const store = (await openTab(memoryStorage())).store()
    store.patch(events, { text: 'mine' })
    expect(store.get({ ...events, connectionId: 'c2' }).text).toBe('')
  })

  it('says when the browser has no room, and saves the other drafts all the same', async () => {
    shared = memoryStorage(200)
    vi.stubGlobal('localStorage', shared)
    const session = memoryStorage(200)
    const store = (await openTab(session)).store()
    const big = renderHook(() => store.useDraft(texts))
    act(() => store.patch(texts, { text: 'old' }))
    expect(big.result.current[0]).toMatchObject({ value: { text: 'old' }, savedIn: 'tab' })

    act(() => store.patch(texts, { text: 'x'.repeat(500) }))
    store.patch(events, { text: 'second' })

    expect(big.result.current[0].savedIn).toBe('nowhere')
    expect(big.result.current[0].value.text).toHaveLength(500)
    const reloaded = (await openTab(session)).store()
    expect(reloaded.get(events).text).toBe('second')
    expect(reloaded.get(texts).text).toBe('cut')
    expect((await openTab(memoryStorage())).store().get(texts).text).toBe('cut')
  })

  it('reads the whole draft again when the tab had room for a part of it only', async () => {
    const session = memoryStorage(200)
    const store = (await openTab(session)).store()
    const draft = renderHook(() => store.useDraft(texts))
    act(() => store.patch(texts, { text: 'x'.repeat(500) }))
    expect(draft.result.current[0].savedIn).toBe('shared')
    expect((await openTab(session)).store().get(texts).text).toHaveLength(500)
  })

  it('says that a draft is not kept any more once another tab saves its own over it', async () => {
    const store = (await openTab(memoryStorage(200))).store()
    const draft = renderHook(() => store.useDraft(texts))
    act(() => store.patch(texts, { text: 'x'.repeat(500) }))
    ;(await openTab(memoryStorage())).store().patch(texts, { text: 'other' })
    const key = shared.key(0)!

    act(() => void window.dispatchEvent(new StorageEvent('storage', { key, newValue: '1:{"text":"other"}' })))
    expect(draft.result.current[0]).toMatchObject({ savedIn: 'nowhere', value: { text: 'x'.repeat(500) } })
  })

  it('says after a reload that another tab took the place of the whole draft', async () => {
    const session = memoryStorage(200)
    const store = (await openTab(session)).store()
    act(() => store.patch(texts, { text: 'x'.repeat(500) }))
    ;(await openTab(memoryStorage())).store().patch(texts, { text: 'other' })

    const reloaded = (await openTab(session)).store()
    const draft = renderHook(() => reloaded.useDraft(texts))
    expect(draft.result.current[0]).toMatchObject({ savedIn: 'cut', value: { text: 'cut' } })
    act(() => reloaded.patch(texts, { text: 'new' }))
    expect(draft.result.current[0].savedIn).toBe('tab')
  })

  it('leaves the drafts of a deleted connection to the tab that has them', async () => {
    const session = memoryStorage()
    const tab = await openTab(session)
    tab.store().patch(events, { text: 'typed' })
    tab.unshareConnectionDrafts('c1')

    expect(shared.length).toBe(0)
    expect((await openTab(session)).store().ofConnection('c1')).toEqual([{ streamName: 'EVENTS', value: { text: 'typed', size: 1 } }])
    expect((await openTab(memoryStorage())).store().ofConnection('c1')).toEqual([])
  })

  it('works without any storage', async () => {
    const forbidden = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    vi.stubGlobal('localStorage', { getItem: forbidden, setItem: forbidden, removeItem: forbidden, key: forbidden })
    const store = (await openTab({ getItem: forbidden, setItem: forbidden, removeItem: forbidden } as unknown as Storage)).store()

    store.patch(events, { text: 'typed' })

    expect(store.get(events).text).toBe('typed')
  })

  it('drops a saved draft of another shape', async () => {
    const store = (await openTab(memoryStorage())).store()
    store.patch(events, { text: 'fine' })
    const key = shared.key(0)!
    shared.setItem(key, '1:{"text":5}')
    expect((await openTab(memoryStorage())).store().get(events)).toEqual({ text: '', size: 1 })
    shared.setItem(key, 'garbage')
    expect((await openTab(memoryStorage())).store().get(events)).toEqual({ text: '', size: 1 })
  })

  it('leaves a draft of one tab out of the others when told to', async () => {
    const session = memoryStorage()
    ;(await openTab(session)).store({ tabOnly: true }).patch(events, { text: 'here' })
    expect((await openTab(session)).store({ tabOnly: true }).get(events).text).toBe('here')
    expect((await openTab(memoryStorage())).store({ tabOnly: true }).get(events).text).toBe('')
  })

  it('removes old drafts and those of a deleted connection', async () => {
    const session = memoryStorage()
    const tab = await openTab(session)
    const store = tab.store()
    store.patch(events, { text: 'fresh' })
    store.patch({ connectionId: 'c2', streamName: 'S' }, { text: 'other' })
    shared.setItem('natscope:draft:test:c1:OLD', '1000:{"text":"old"}')
    shared.setItem('unrelated', '1000:x')

    tab.dropOldDrafts()
    expect(shared.getItem('natscope:draft:test:c1:OLD')).toBeNull()
    expect(shared.getItem('unrelated')).not.toBeNull()

    tab.dropConnectionDrafts('c1')
    expect(store.get(events).text).toBe('')
    expect(store.get({ connectionId: 'c2', streamName: 'S' }).text).toBe('other')
  })

  it('keeps the patcher stable across renders, so effects can depend on it', async () => {
    const store = (await openTab(memoryStorage())).store()
    const { result, rerender } = renderHook(() => store.useDraft({ connectionId: 'c1', streamName: 'S' }))
    const patch = result.current[1]
    act(() => patch({ text: 'x' }))
    rerender()
    expect(result.current[0].value.text).toBe('x')
    expect(result.current[1]).toBe(patch)
  })
})
