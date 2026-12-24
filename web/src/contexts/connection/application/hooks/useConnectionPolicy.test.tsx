import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import * as connectionsApi from '@/api/connections'
import type { SavedConnection } from '@/api/connections'
import { useConnectionPolicy } from './useConnectionPolicy'

vi.mock('@/api/connections', () => ({ getConnections: vi.fn() }))

const getConnectionsMock = vi.mocked(connectionsApi.getConnections)

function policyAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
  return renderHook(() => ({ policy: useConnectionPolicy(), navigate: useNavigate() }), { wrapper }).result
}

const saved = (over: Partial<SavedConnection>): SavedConnection => ({
  id: 'x', name: 'x', urls: ['nats://x'], readOnly: false, createdAt: 0, updatedAt: 0, ...over,
})

describe('useConnectionPolicy', () => {
  beforeEach(() => {
    getConnectionsMock.mockResolvedValue([
      saved({ id: 'prod', readOnly: true, label: { text: 'PROD', color: 'red' } }),
      saved({ id: 'dev' }),
    ])
  })

  it('follows the connection in the address', async () => {
    const result = policyAt('/c/prod/streams')
    await waitFor(() => expect(result.current.policy).toEqual({ readOnly: true, label: { text: 'PROD', color: 'red' }, known: true }))

    act(() => void result.current.navigate('/c/dev/streams'))

    expect(result.current.policy).toEqual({ readOnly: false, label: null, known: true })
  })

  it('stays read-only until the connection list says otherwise', async () => {
    let answer: (list: SavedConnection[]) => void = () => {}
    getConnectionsMock.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const result = policyAt('/c/dev/streams')
    expect(result.current.policy).toEqual({ readOnly: true, label: null, known: false })

    act(() => answer([saved({ id: 'dev' })]))
    await waitFor(() => expect(result.current.policy).toEqual({ readOnly: false, label: null, known: true }))
  })

  it('knows nothing about a connection that is not there', async () => {
    const result = policyAt('/c/gone/streams')
    await act(async () => {})
    expect(result.current.policy).toEqual({ readOnly: true, label: null, known: false })
  })
})
