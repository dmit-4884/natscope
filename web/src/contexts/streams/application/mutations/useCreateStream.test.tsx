import { describe, expect, it, vi } from 'vitest'
import { Code, ConnectError } from '@connectrpc/connect'
import { create, toBinary } from '@bufbuild/protobuf'
import { QueryClientProvider } from '@tanstack/react-query'
import { renderHook, act } from '@testing-library/react'
import type { ReactNode } from 'react'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'

const mocks = vi.hoisted(() => ({ createStream: vi.fn(), toastError: vi.fn() }))

vi.mock('@/api/management', () => ({ createStream: mocks.createStream }))
vi.mock('@/utils/toast', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }))

import { createQueryClient } from '@/hooks/queryClient'
import { useCreateStream } from './useStreamMutations'

function overlapError(): ConnectError {
  const err = new ConnectError('subjects overlap with ORDERS (orders.>)', Code.InvalidArgument)
  err.details = [
    {
      type: ErrorInfoSchema.typeName,
      value: toBinary(ErrorInfoSchema, create(ErrorInfoSchema, { reason: 'NATS_API_ERROR', metadata: { err_code: '10065' } })),
    },
  ]
  return err
}

describe('useCreateStream', () => {
  it('passes on which streams the subjects overlap with', async () => {
    mocks.createStream.mockRejectedValue(overlapError())
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={createQueryClient()}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useCreateStream('c1'), { wrapper })

    await act(async () => {
      await result.current.mutateAsync({ name: 'NEW', subjects: ['orders.new'] }).catch(() => {})
    })

    expect(mocks.toastError).toHaveBeenCalledWith('Failed to create stream: Subjects overlap with ORDERS (orders.>)')
  })
})
