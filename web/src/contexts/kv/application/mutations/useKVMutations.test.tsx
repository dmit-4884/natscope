import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as api from '@/api/management'
import { useKVKey } from '../queries'
import { usePutKVKey } from './useKVMutations'

vi.mock('@/utils/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/api/management', () => ({ getKVKey: vi.fn(), putKVKey: vi.fn() }))

const revision = (n: number) => ({ key: 'flag', value: btoa(`v${n}`), revision: n }) as unknown as Awaited<ReturnType<typeof api.getKVKey>>

describe('usePutKVKey', () => {
  it('loads the current value after a refused save, so the edit can be redone on it', async () => {
    vi.mocked(api.getKVKey).mockResolvedValueOnce(revision(1)).mockResolvedValueOnce(revision(2))
    vi.mocked(api.putKVKey).mockRejectedValue(new Error('The value changed since you loaded it'))
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const { result } = renderHook(() => ({ entry: useKVKey('c1', 'CONFIG', 'flag'), put: usePutKVKey('c1', 'CONFIG') }), { wrapper })
    await waitFor(() => expect(result.current.entry.data?.revision).toBe(1))

    await act(async () => {
      await result.current.put.mutateAsync({ key: 'flag', value: 'mine', expectedRevision: 1 }).catch(() => undefined)
    })

    await waitFor(() => expect(result.current.entry.data?.revision).toBe(2))
  })
})
