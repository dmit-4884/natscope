import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useSubjectStream } from './useSubjectStream'

const streams = vi.hoisted(() => ({ data: undefined as unknown }))
vi.mock('./useStreamList', () => ({ useStreams: () => streams }))

describe('useSubjectStream', () => {
  it('finds the stream that takes a subject, and tells none from unknown', () => {
    const { result, rerender } = renderHook(() => useSubjectStream('c1'))
    expect(result.current('orders.new')).toBeUndefined()

    streams.data = { streams: [{ name: 'EMPTY' }, { name: 'ORDERS', subjects: ['orders.*', 'refunds.>'] }] }
    rerender()
    expect(result.current('orders.new')?.name).toBe('ORDERS')
    expect(result.current('orders.new.eu')).toBeNull()
  })
})
