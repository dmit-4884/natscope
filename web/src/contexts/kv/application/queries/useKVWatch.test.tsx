import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { create, toBinary } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import type { KVChange, KVKeyList, KVKeysQuery } from '@/types/management'
import { kvKeys } from './kvKeys'
import { isGap, useKVWatch, type WatchedChange } from './useKVWatch'

const watch = vi.hoisted(() => ({
  push: null as null | ((batch: KVChange[]) => void),
  offline: null as null | ((on: boolean) => void),
  reread: null as null | (() => void),
  fail: null as null | ((err: Error) => void),
  end: null as null | (() => void),
  calls: [] as Array<{ bucket: string; filter: string }>,
  takeOvers: [] as boolean[],
}))

vi.mock('@/api/management', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/management')>()),
  watchKV: (_conn: string, bucket: string, filter: string, signal: AbortSignal, browser?: { takeOver: boolean }) => {
    watch.calls.push({ bucket, filter })
    watch.takeOvers.push(!!browser?.takeOver)
    const queue: Array<{ changes: KVChange[]; offline: boolean; reread: boolean }> = []
    let wake: (() => void) | null = null
    let error: Error | null = null
    let done = false
    const notify = () => {
      wake?.()
      wake = null
    }
    watch.push = (batch) => {
      queue.push({ changes: batch, offline: false, reread: false })
      notify()
    }
    watch.offline = (on) => {
      queue.push({ changes: [], offline: on, reread: false })
      notify()
    }
    watch.reread = () => {
      queue.push({ changes: [], offline: false, reread: true })
      notify()
    }
    watch.fail = (err) => {
      error = err
      notify()
    }
    watch.end = () => {
      done = true
      notify()
    }
    signal.addEventListener('abort', () => {
      done = true
      notify()
    })
    return (async function* () {
      for (;;) {
        if (queue.length) {
          yield queue.shift()!
          continue
        }
        if (error) throw error
        if (done) return
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      }
    })()
  },
}))

function change(key: string, operation: KVChange['operation'], revision: number): KVChange {
  return { key, operation, revision, created: 0, value: btoa('v'), size: 1 }
}

const ALL: KVKeysQuery = { filter: '', contains: '', deleted: false, limit: 1000 }
const listOf = (names: string[], total = names.length): KVKeyList => ({ keys: names.map((name) => ({ name, operation: 'put' })), total, incomplete: false })
const keysOf = (changes: WatchedChange[]) => changes.map((change) => (isGap(change) ? 'gap' : change.key))

function setup(enabled = true, filter = '', list = listOf(['a', 'b'])) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const listKey = kvKeys.list('conn-1', 'CONFIG', { ...ALL, filter })
  client.setQueryData<KVKeyList>(listKey, list)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const hook = renderHook(({ on }) => useKVWatch('conn-1', 'CONFIG', filter, on), { wrapper, initialProps: { on: enabled } })
  const names = () => client.getQueryData<KVKeyList>(listKey)?.keys.map((key) => key.name)
  return { client, hook, listKey, names }
}

describe('useKVWatch', () => {
  beforeEach(() => {
    watch.push = null
    watch.offline = null
    watch.fail = null
    watch.end = null
    watch.calls = []
  })

  it('stays off until it is turned on', () => {
    const { hook } = setup(false)

    expect(hook.result.current.status).toBe('off')
    expect(watch.calls).toHaveLength(0)
  })

  it('is live once the empty first batch arrives', async () => {
    const { hook } = setup(true, 'orders.*')
    expect(hook.result.current.status).toBe('starting')
    expect(watch.calls).toEqual([{ bucket: 'CONFIG', filter: 'orders.*' }])

    act(() => watch.push!([]))

    await waitFor(() => expect(hook.result.current.status).toBe('live'))
  })

  it('reads the open key and the list again each time a watch starts, or when keys left unseen', async () => {
    const { client, hook, listKey } = setup()
    const shown = [listKey, kvKeys.key('conn-1', 'CONFIG', 'a'), kvKeys.history('conn-1', 'CONFIG', 'a'), kvKeys.bucket('conn-1', 'CONFIG')]
    const areOld = () => shown.map((key) => client.getQueryState(key)?.isInvalidated)
    const refresh = () => shown.forEach((key) => client.setQueryData(key, (old: unknown) => ({ ...(old as object) })))

    refresh()
    expect(areOld()).toEqual([false, false, false, false])
    act(() => watch.push!([]))
    await waitFor(() => expect(areOld()).toEqual([true, true, true, true]))

    refresh()
    act(() => watch.reread!())
    await waitFor(() => expect(areOld()).toEqual([true, true, true, true]))

    refresh()
    act(() => hook.result.current.restart())
    act(() => watch.push!([]))
    await waitFor(() => expect(areOld()).toEqual([true, true, true, true]))

    refresh()
    act(() => watch.offline!(true))
    act(() => watch.offline!(false))
    await waitFor(() => expect(areOld()).toEqual([true, true, true, true]))
  })

  it('lists the newest change first and puts the keys in their place', async () => {
    const { hook, names } = setup()
    act(() => watch.push!([]))
    act(() => watch.push!([change('aa', 'put', 3), change('a', 'delete', 4)]))

    await waitFor(() => expect(keysOf(hook.result.current.changes)).toEqual(['a', 'aa']))
    expect(names()).toEqual(['aa', 'b'])
  })

  it('reads a cut list again, but not at once, when it cannot tell how many keys match now', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { client, listKey, names } = setup(true, '', listOf(['a', 'b'], 9))
      act(() => watch.push!([]))
      act(() => watch.push!([change('c', 'put', 3), change('a', 'delete', 4)]))
      await waitFor(() => expect(names()).toEqual(['b']))
      expect(client.getQueryState(listKey)?.isInvalidated).toBe(false)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000)
      })
      expect(client.getQueryState(listKey)?.isInvalidated).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the changes through a pause and marks where some may be missing', async () => {
    const { hook } = setup()
    act(() => watch.push!([]))
    act(() => watch.push!([change('a', 'put', 3)]))
    await waitFor(() => expect(keysOf(hook.result.current.changes)).toEqual(['a']))

    act(() => hook.result.current.restart())
    act(() => watch.push!([]))
    act(() => watch.push!([change('b', 'put', 9)]))
    await waitFor(() => expect(keysOf(hook.result.current.changes)).toEqual(['b', 'gap', 'a']))
  })

  it('reconnects by itself when the watch drops or ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { hook } = setup()
      act(() => watch.push!([]))
      act(() => watch.fail!(new Error('Failed to fetch')))

      await waitFor(() => expect(hook.result.current.status).toBe('reconnecting'))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000)
      })
      expect(watch.calls).toHaveLength(2)

      act(() => watch.end!())
      await waitFor(() => expect(hook.result.current.status).toBe('reconnecting'))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000)
      })
      expect(watch.calls).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a watch that stops for good and starts again on restart', async () => {
    const { hook } = setup()
    act(() => watch.push!([]))
    act(() => watch.fail!(new ConnectError('bucket not found', Code.NotFound)))

    await waitFor(() => expect(hook.result.current.status).toBe('stopped'))
    expect(hook.result.current.error).toMatch(/Bucket not found/)

    act(() => hook.result.current.restart())

    expect(hook.result.current.status).toBe('starting')
    expect(watch.calls).toHaveLength(2)
  })

  it('lets go of the watch while the page is hidden and starts it again once shown', () => {
    let visibility: DocumentVisibilityState = 'visible'
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
    const setVisibility = (next: DocumentVisibilityState) => {
      visibility = next
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      const { hook } = setup()
      expect(watch.calls).toHaveLength(1)

      act(() => setVisibility('hidden'))
      expect(hook.result.current.status).toBe('off')

      act(() => setVisibility('visible'))
      expect(watch.calls).toHaveLength(2)
      expect(hook.result.current.status).toBe('starting')
    } finally {
      spy.mockRestore()
    }
  })

  it('says when the bucket stream goes offline and turns live again when it is back', async () => {
    const { hook } = setup()
    act(() => watch.push!([]))
    await waitFor(() => expect(hook.result.current.status).toBe('live'))

    act(() => watch.offline!(true))
    await waitFor(() => expect(hook.result.current.status).toBe('offline'))

    act(() => watch.offline!(false))
    await waitFor(() => expect(hook.result.current.status).toBe('live'))
    expect(watch.calls).toHaveLength(1)
  })

  it('stops the watch when it is turned off', async () => {
    const { hook } = setup()
    act(() => watch.push!([]))
    await waitFor(() => expect(hook.result.current.status).toBe('live'))

    hook.rerender({ on: false })

    expect(hook.result.current.status).toBe('off')
  })

  it('says that other tabs are live instead, and takes the place of one on request', async () => {
    const { hook } = setup()
    await waitFor(() => expect(watch.fail).not.toBeNull())
    const full = new ConnectError('full', Code.ResourceExhausted)
    full.details = [{ type: ErrorInfoSchema.typeName, value: toBinary(ErrorInfoSchema, create(ErrorInfoSchema, { reason: 'LIVE_TOO_MANY' })) }]
    act(() => watch.fail!(full))

    await waitFor(() => expect(hook.result.current).toMatchObject({ status: 'stopped', crowdedOut: true }))
    const before = watch.takeOvers.length
    act(() => hook.result.current.restart())
    await waitFor(() => expect(watch.takeOvers).toHaveLength(before + 1))
    expect(watch.takeOvers.slice(-2)).toEqual([false, true])
  })
})
