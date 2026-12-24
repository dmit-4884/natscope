import { describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import * as api from '@/api/messages'
import type { StreamPage } from '@/api/messages'
import { streamKeys } from '@/contexts/streams'
import { useMessages } from './useMessages'

vi.mock('@/api/messages', () => ({ getMessages: vi.fn() }))

const page: StreamPage = { messages: [], has_more: false, next_seq: 0, stream_first_seq: 1, stream_deleted: 0 }

function renderMessages() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  vi.mocked(api.getMessages).mockResolvedValueOnce(page).mockReturnValue(new Promise(() => {}))
  return renderHook(
    ({ limit, subject }: { limit: number; subject?: string }) =>
      useMessages('ORDERS', { connection_id: 'conn-1', limit, subject_filter: subject }),
    { wrapper, initialProps: { limit: 50 } as { limit: number; subject?: string } },
  )
}

describe('useMessages', () => {
  it('keeps the page on screen while only its size changes', async () => {
    const { result, rerender } = renderMessages()
    await waitFor(() => expect(result.current.data).toBe(page))

    rerender({ limit: 100 })

    expect(result.current.data).toBe(page)
  })

  it('drops the page when the filter changes', async () => {
    const { result, rerender } = renderMessages()
    await waitFor(() => expect(result.current.data).toBe(page))

    rerender({ limit: 50, subject: 'orders.paid' })

    expect(result.current.data).toBeUndefined()
  })

  describe('when the page opens again', () => {
    function setup() {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
      const open = () => renderHook(() => useMessages('ORDERS', { connection_id: 'conn-1', limit: 50 }), { wrapper })
      return { client, open }
    }

    it('shows the cached page without asking the server', async () => {
      vi.mocked(api.getMessages).mockReset().mockResolvedValue(page)
      const { open } = setup()
      const first = open()
      await waitFor(() => expect(first.result.current.data).toBe(page))
      first.unmount()

      expect(open().result.current.data).toBe(page)
      expect(api.getMessages).toHaveBeenCalledTimes(1)
    })

    it('reads the messages again after a purge or a mapping change invalidated them', async () => {
      const purged: StreamPage = { messages: [], has_more: false, next_seq: 9, stream_first_seq: 1, stream_deleted: 0 }
      vi.mocked(api.getMessages).mockReset().mockResolvedValueOnce(page).mockResolvedValueOnce(purged)
      const { client, open } = setup()
      const first = open()
      await waitFor(() => expect(first.result.current.data).toBe(page))
      first.unmount()

      await client.invalidateQueries({ queryKey: streamKeys.messages('conn-1', 'ORDERS') })
      const second = open()

      await waitFor(() => expect(second.result.current.data).toEqual(purged))
    })
  })
})
