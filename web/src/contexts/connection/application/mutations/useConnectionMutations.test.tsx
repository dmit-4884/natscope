import { describe, it, expect, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createConnection } from '@/api/connections'
import { shouldToastMutationError } from '@/utils/mutationErrorPolicy'
import { connectionKeys } from '../queries/connectionKeys'
import { useCreateConnection, useImportCliContexts, useTestConnection, useUpdateConnection } from './useConnectionMutations'

vi.mock('@/api/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/connections')>()),
  createConnection: vi.fn().mockRejectedValue(new Error('Connection name already in use')),
  updateConnection: vi.fn().mockRejectedValue(new Error('Connection name already in use')),
  testConnection: vi.fn().mockRejectedValue(new Error('backend unavailable')),
  importCliContexts: vi.fn().mockRejectedValue(new Error('backend unavailable')),
}))

function setup() {
  const toasted: string[] = []
  const client = new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _vars, _ctx, mutation) => {
        if (shouldToastMutationError(mutation)) toasted.push((error as Error).message)
      },
    }),
  })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return { toasted, wrapper, client }
}

describe('connection save mutations', () => {
  it('toast their errors by default', async () => {
    const { toasted, wrapper } = setup()
    const { result } = renderHook(() => useCreateConnection(), { wrapper })

    await act(async () => {
      await result.current.mutateAsync({ name: 'local', urls: ['nats://x'] }).catch(() => undefined)
    })
    expect(toasted).toEqual(['Connection name already in use'])
  })

  it('leave the error to a form that shows it itself', async () => {
    const { toasted, wrapper } = setup()
    const create = renderHook(() => useCreateConnection({ silent: true }), { wrapper })
    const update = renderHook(() => useUpdateConnection({ silent: true }), { wrapper })

    const test = renderHook(() => useTestConnection({ silent: true }), { wrapper })

    await act(async () => {
      await create.result.current.mutateAsync({ name: 'local', urls: ['nats://x'] }).catch(() => undefined)
      await update.result.current.mutateAsync({ id: 'c1', connection: { name: 'local' } }).catch(() => undefined)
      await test.result.current.mutateAsync({ urls: ['nats://x'] }).catch(() => undefined)
    })
    expect(toasted).toEqual([])
  })
})

describe('useCreateConnection', () => {
  it('has the new connection in the list at once, for its page to find it', async () => {
    const created = { id: 'new', name: 'local', urls: ['nats://x'], readOnly: false, createdAt: 0, updatedAt: 0 }
    vi.mocked(createConnection).mockResolvedValueOnce(created)
    const { wrapper, client } = setup()
    client.setQueryData(connectionKeys.all, [])
    const { result } = renderHook(() => useCreateConnection(), { wrapper })

    await act(async () => {
      await result.current.mutateAsync({ name: 'local', urls: ['nats://x'] })
    })

    expect(client.getQueryData(connectionKeys.all)).toEqual([created])
  })
})

describe('useImportCliContexts', () => {
  it('refreshes the connections even when the import fails, as some may have been created', async () => {
    const { wrapper, client } = setup()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(() => useImportCliContexts(), { wrapper })

    await act(async () => {
      await result.current.mutateAsync({ names: ['a', 'b'], files: [] }).catch(() => undefined)
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: connectionKeys.all })
  })
})
