import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Code, ConnectError } from '@connectrpc/connect'
import type { ReactNode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { createTestQueryClient, renderHook, waitFor } from '@/test/utils'
import { getMessage } from '@/api/messages'
import { OtherMessageError } from '@/contexts/messages'
import type { SelectedMessage } from '@/types/messages'
import type { Message } from '@/types/nats'
import { parseMessageLink } from './messageLink'
import { useLinkedMessage } from './useLinkedMessage'

vi.mock('@/api/messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/messages')>()),
  getMessage: vi.fn(),
}))

const mockedGet = vi.mocked(getMessage)

const AT = Date.UTC(2026, 9, 5)
const link = (sequence: number) => `${sequence}-${AT}`

function message(sequence: number): Message {
  return { sequence, subject: 'orders.paid', timestamp: AT, data_base64: 'e30=', data_size: 2, content_type: 'json' }
}

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={createTestQueryClient()}>{children}</QueryClientProvider>
}

function linked(param: string | null, selected: SelectedMessage | null = null) {
  const onFound = vi.fn()
  const onMissing = vi.fn()
  renderHook(
    () => useLinkedMessage({ connectionId: 'conn-1', streamName: 'ORDERS', param, selected, maxPayloadBytes: 100, onFound, onMissing }),
    { wrapper },
  )
  return { onFound, onMissing }
}

describe('parseMessageLink', () => {
  it('reads the number and the time of a stored message and ignores anything else', () => {
    expect(parseMessageLink('22-1798049262930')).toEqual({ sequence: 22, timestamp: 1798049262930 })
    expect(parseMessageLink('22')).toEqual({ sequence: 22 })
    for (const other of ['live-abc', '', '0', '9007199254740993', null]) expect(parseMessageLink(other)).toBeNull()
  })
})

describe('useLinkedMessage', () => {
  beforeEach(() => {
    mockedGet.mockReset()
  })

  it('opens the message a link names', async () => {
    mockedGet.mockResolvedValue(message(22))
    const { onFound } = linked(link(22))

    await waitFor(() => expect(onFound).toHaveBeenCalledWith(expect.objectContaining({ id: 'history-22', sequence: 22 })))
    expect(mockedGet).toHaveBeenCalledWith('conn-1', 'ORDERS', 22, expect.any(AbortSignal), 100)
  })

  it('does not fetch the message that is already open', () => {
    const { onFound } = linked(link(22), { id: 'history-22', sequence: 22, subject: 'orders.paid', timestamp: AT, data_base64: '', data_size: 0 })

    expect(mockedGet).not.toHaveBeenCalled()
    expect(onFound).not.toHaveBeenCalled()
  })

  it('reports a message that left the stream', async () => {
    mockedGet.mockRejectedValue(new ConnectError('gone', Code.NotFound))
    const { onFound, onMissing } = linked(link(7))

    await waitFor(() => expect(onMissing).toHaveBeenCalledWith(7, expect.any(ConnectError)))
    expect(onFound).not.toHaveBeenCalled()
  })

  it('does not open another message that has the number now', async () => {
    mockedGet.mockResolvedValue({ ...message(7), timestamp: AT + 1 })
    const { onFound, onMissing } = linked(link(7))

    await waitFor(() => expect(onMissing).toHaveBeenCalledWith(7, expect.any(OtherMessageError)))
    expect(onFound).not.toHaveBeenCalled()
  })

  it('opens whatever has the number of a link without a time', async () => {
    mockedGet.mockResolvedValue(message(7))
    const { onFound } = linked('7')
    await waitFor(() => expect(onFound).toHaveBeenCalled())
  })

  it('keeps an open message whose sequence a number cannot hold', () => {
    const { onMissing } = linked('9007199254740993', {
      id: 'history-9007199254740993',
      sequence: 9007199254740992,
      subject: 'orders.paid',
      timestamp: AT,
      data_base64: '',
      data_size: 0,
    })
    expect(mockedGet).not.toHaveBeenCalled()
    expect(onMissing).not.toHaveBeenCalled()
  })

  it('keeps the message clicked last while the address still names the one before', async () => {
    mockedGet.mockResolvedValue(message(20))
    const onFound = vi.fn()
    const client = createTestQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const view = renderHook(
      ({ param, selected }: { param: string; selected: SelectedMessage | null }) =>
        useLinkedMessage({ connectionId: 'conn-1', streamName: 'ORDERS', param, selected, maxPayloadBytes: 100, onFound, onMissing: vi.fn() }),
      { wrapper, initialProps: { param: link(20), selected: null as SelectedMessage | null } },
    )
    await waitFor(() => expect(onFound).toHaveBeenCalledTimes(1))
    const open = (sequence: number): SelectedMessage => ({ id: `history-${sequence}`, sequence, subject: 's', timestamp: AT, data_base64: '', data_size: 0 })
    view.rerender({ param: link(20), selected: open(20) })

    view.rerender({ param: link(20), selected: open(77) })
    await new Promise((resolve) => setTimeout(resolve, 20))
    view.rerender({ param: link(77), selected: open(77) })
    expect(onFound).toHaveBeenCalledTimes(1)

    mockedGet.mockResolvedValue(message(21))
    view.rerender({ param: link(21), selected: open(77) })
    await waitFor(() => expect(onFound).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'history-21' })))
  })

  it('reads the message of the address again after everything read from the connection was dropped', async () => {
    mockedGet.mockResolvedValue(message(20))
    const onFound = vi.fn()
    const client = createTestQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
    const view = renderHook(
      ({ selected }: { selected: SelectedMessage | null }) =>
        useLinkedMessage({ connectionId: 'conn-1', streamName: 'ORDERS', param: link(20), selected, maxPayloadBytes: 100, onFound, onMissing: vi.fn() }),
      { wrapper, initialProps: { selected: { id: 'history-20', sequence: 20, subject: 's', timestamp: AT, data_base64: '', data_size: 0 } as SelectedMessage | null } },
    )
    view.rerender({ selected: null })
    await waitFor(() => expect(onFound).toHaveBeenCalled())
  })
})
