import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { createTestQueryClient, act, renderHook } from '@/test/utils'
import { getSourceVersions } from '@/api/protoSources'
import { rereadSharedData } from '@/hooks/sharedData'
import { useSourceChanges } from './useProtoSources'

vi.mock('@/api/protoSources', () => ({ getSourceVersions: vi.fn() }))
vi.mock('@/hooks/sharedData', () => ({ rereadSharedData: vi.fn(), sharedDataChanged: vi.fn() }))

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('reads again what the server says has changed', async () => {
  const client = createTestQueryClient()
  const next = async (sources: string, schemas: string) => {
    vi.mocked(getSourceVersions).mockResolvedValue({ sources, schemas })
    vi.mocked(rereadSharedData).mockClear()
    await act(() => vi.advanceTimersByTimeAsync(2_100))
  }
  vi.mocked(getSourceVersions).mockResolvedValue({ sources: '1', schemas: '1' })
  renderHook(() => useSourceChanges(), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
  await next('1', '1')
  expect(rereadSharedData).not.toHaveBeenCalled()
  await next('2', '1')
  expect(rereadSharedData).toHaveBeenLastCalledWith(client, ['sources'])
  await next('3', '2')
  expect(rereadSharedData).toHaveBeenLastCalledWith(client, ['schemas'])
})
