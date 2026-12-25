import { describe, expect, it, vi } from 'vitest'
import { Code, ConnectError } from '@connectrpc/connect'
import { renderHook } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { isOutcomeUnknown } from '@/api/errors'
import { settingsClient } from '@/api/grpc/clients'
import { NoAnswerError } from '@/api/grpc/noAnswer'
import { createTestQueryClient } from '@/test/utils'
import { useUpdateSettings } from './useUpdateSettings'

vi.mock('@/api/grpc/clients', () => ({ settingsClient: { updateSettings: vi.fn() } }))

describe('useUpdateSettings', () => {
  it('leaves it visible that the answer was lost', async () => {
    vi.mocked(settingsClient.updateSettings).mockRejectedValue(
      new ConnectError('lost', Code.Unavailable, undefined, undefined, new NoAnswerError('unreachable')),
    )
    const { result } = renderHook(() => useUpdateSettings({ silent: true }), {
      wrapper: ({ children }) => <QueryClientProvider client={createTestQueryClient()}>{children}</QueryClientProvider>,
    })

    const error: unknown = await result.current.mutateAsync({}).catch((err: unknown) => err)
    expect(isOutcomeUnknown(error)).toBe(true)
  })
})
