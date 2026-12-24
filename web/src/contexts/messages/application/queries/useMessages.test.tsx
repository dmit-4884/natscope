import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { getMessages, type StreamPage } from '@/api/messages'
import { streamKeys } from '@/contexts/streams'
import { useMessages } from './useMessages'

vi.mock('@/api/messages', () => ({ getMessages: vi.fn() }))

/** The numbers in the stream; the server reads them backward. */
let stream: number[] = []

function serve(_stream: string, { start_seq = Infinity, limit = 50 }: { start_seq?: number | bigint; limit?: number }): Promise<StreamPage> {
  const left = stream.filter((sequence) => sequence <= start_seq).sort((a, b) => b - a)
  const taken = left.slice(0, limit)
  return Promise.resolve({
    messages: taken.map((sequence) => ({ sequence, subject: 's', timestamp: sequence, data_base64: '', data_size: 0, content_type: 'text' })),
    has_more: left.length > limit,
    next_seq: (taken[taken.length - 1] ?? 1) - 1,
    stream_first_seq: 1,
    stream_deleted: 0,
  })
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const open = () =>
    renderHook(({ limit, subject }: { limit: number; subject?: string }) => useMessages('conn-1', 'ORDERS', { limit, subject_filter: subject }), {
      wrapper,
      initialProps: { limit: 2 } as { limit: number; subject?: string },
    })
  return { client, open }
}

type Hook = ReturnType<ReturnType<typeof setup>['open']>
const shown = ({ result }: Hook) => result.current.messages.map((m) => m.sequence)

describe('useMessages', () => {
  beforeEach(() => {
    stream = [1, 2, 3, 4, 5, 6]
    vi.mocked(getMessages).mockReset().mockImplementation(serve)
  })

  it('keeps the messages on screen while only the page size changes, and drops them with another filter', async () => {
    const list = setup().open()
    await waitFor(() => expect(shown(list)).toEqual([6, 5]))
    vi.mocked(getMessages).mockReturnValue(new Promise(() => {}))

    list.rerender({ limit: 100 })
    expect(shown(list)).toEqual([6, 5])
    list.rerender({ limit: 100, subject: 'orders.paid' })
    expect(shown(list)).toEqual([])
  })

  it('reads the stream again when the list opens again, with what it showed on screen meanwhile', async () => {
    const { open } = setup()
    const first = open()
    await waitFor(() => expect(shown(first)).toEqual([6, 5]))
    first.unmount()
    stream.push(7)

    const second = open()
    expect(shown(second)).toEqual([6, 5])
    await waitFor(() => expect(shown(second)).toEqual([7, 6]))
  })

  it('reads every loaded page again, without a gap or a repeat', async () => {
    const { client, open } = setup()
    const list = open()
    await waitFor(() => expect(shown(list)).toEqual([6, 5]))
    act(() => void list.result.current.fetchNextPage())
    await waitFor(() => expect(shown(list)).toEqual([6, 5, 4, 3]))
    stream = [1, 2, 3, 5, 6, 7]

    act(() => void client.invalidateQueries({ queryKey: streamKeys.messages('conn-1', 'ORDERS') }))
    await waitFor(() => expect(shown(list)).toEqual([7, 6, 5, 3]))
  })
})
