import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { Code, ConnectError } from '@connectrpc/connect'
import * as messagesApi from '@/api/messages'
import type { StreamPage } from '@/api/messages'
import type { Message } from '@/types/nats'
import type { SelectedMessage } from '@/types/messages'
import { useMessageNavigation, type UseMessageNavigationOptions } from './useMessageNavigation'

vi.mock('@/api/messages', () => ({
  getMessages: vi.fn(),
  getMessage: vi.fn(),
}))

vi.mock('@/utils/toast', () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}))

const api = vi.mocked(messagesApi)

function msg(sequence: number): Message {
  return {
    sequence,
    subject: `orders.${sequence}`,
    timestamp: sequence * 1000,
    data_base64: '',
    data_size: 0,
    content_type: 'json',
  }
}

function res(seqs: number[]): StreamPage {
  return { messages: seqs.map(msg), has_more: false, next_seq: 0, stream_first_seq: 1, stream_deleted: 0 }
}

function selected(sequence: number): SelectedMessage {
  return {
    id: `history-${sequence}`,
    sequence,
    subject: `orders.${sequence}`,
    timestamp: sequence * 1000,
    data_base64: '',
    data_size: 0,
  }
}

function opts(over: Partial<UseMessageNavigationOptions> = {}): UseMessageNavigationOptions {
  return {
    streamName: 'ORDERS',
    connectionId: 'conn-1',
    selectedMessage: selected(10),
    navQuery: { direction: 'backward', subjectFilter: 'orders.*' },
    onSelectMessage: vi.fn(),
    keyboardEnabled: false,
    ...over,
  }
}

describe('useMessageNavigation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps both buttons steady through a quick step', () => {
    api.getMessages.mockReturnValueOnce(new Promise(() => {}))
    const { result } = renderHook(() => useMessageNavigation(opts()))

    act(() => { result.current.goNext() })

    expect(result.current.prevDisabled).toBe(false)
    expect(result.current.nextDisabled).toBe(false)
    expect(result.current.nextLoading).toBe(false)
  })

  it('shows a slow step as loading', async () => {
    vi.useFakeTimers()
    api.getMessages.mockReturnValueOnce(new Promise(() => {}))
    const { result } = renderHook(() => useMessageNavigation(opts()))

    act(() => { result.current.goNext() })
    act(() => { vi.advanceTimersByTime(250) })

    expect(result.current.nextLoading).toBe(true)
    vi.useRealTimers()
  })

  it('goNext on a backward list fetches seq-1 backward with the list filters', async () => {
    api.getMessages.mockResolvedValueOnce(res([9]))
    const o = opts()
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goNext() })

    await waitFor(() => expect(o.onSelectMessage).toHaveBeenCalled())
    expect(api.getMessages).toHaveBeenCalledWith('ORDERS', {
      connection_id: 'conn-1',
      start_seq: 9,
      direction: 'backward',
      limit: 1,
      subject_filter: 'orders.*',
    }, expect.any(AbortSignal))
    expect(o.onSelectMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'history-9', sequence: 9, isLive: false }),
    )
  })

  it('forward list (jump-to-time): goNext walks newer via forward', async () => {
    api.getMessages.mockResolvedValueOnce(res([11]))
    const o = opts({ navQuery: { direction: 'forward' } })
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goNext() })

    await waitFor(() => expect(o.onSelectMessage).toHaveBeenCalled())
    expect(api.getMessages).toHaveBeenCalledWith(
      'ORDERS',
      expect.objectContaining({ start_seq: 11, direction: 'forward' }),
      expect.any(AbortSignal),
    )
  })

  it('goes on from the cursor of an empty page until it finds a message', async () => {
    api.getMessages
      .mockResolvedValueOnce({ messages: [], has_more: true, next_seq: 8000, stream_first_seq: 1, stream_deleted: 0 })
      .mockResolvedValueOnce({ messages: [], has_more: true, next_seq: 7000, stream_first_seq: 1, stream_deleted: 0 })
      .mockResolvedValueOnce(res([6500]))
    const o = opts({ selectedMessage: selected(9001) })
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goNext() })

    await waitFor(() => expect(o.onSelectMessage).toHaveBeenCalledWith(expect.objectContaining({ sequence: 6500 })))
    expect(api.getMessages.mock.calls.map(([, params]) => params.start_seq)).toEqual([9000, 8000, 7000])
  })

  it('takes a cursor that does not move for the end', async () => {
    api.getMessages.mockResolvedValue({ messages: [], has_more: true, next_seq: 9, stream_first_seq: 1, stream_deleted: 0 })
    const { result } = renderHook(() => useMessageNavigation(opts()))

    act(() => { result.current.goNext() })

    await waitFor(() => expect(result.current.nextDisabled).toBe(true))
    expect(api.getMessages).toHaveBeenCalledTimes(1)
    api.getMessages.mockReset()
  })

  it.each([
    ['the filter', { navQuery: { direction: 'backward' as const, subjectFilter: 'orders.eu' } }],
    ['the stream', { streamName: 'USERS' }],
    ['the selection', { selectedMessage: selected(42) }],
  ])('stops a walk when %s changes', async (_name, change) => {
    api.getMessages.mockReturnValueOnce(new Promise(() => {}))
    const o = opts()
    const { result, rerender } = renderHook((p: UseMessageNavigationOptions) => useMessageNavigation(p), { initialProps: o })
    act(() => { result.current.goNext() })
    const signal = api.getMessages.mock.calls[0][2]
    expect(signal?.aborted).toBe(false)

    rerender({ ...o, ...change })

    expect(signal?.aborted).toBe(true)
    api.getMessages.mockResolvedValueOnce(res([41]))
    act(() => { result.current.goNext() })
    expect(api.getMessages).toHaveBeenCalledTimes(2)
  })

  it('empty response marks the direction as edge; edge resets on selection change', async () => {
    api.getMessages.mockResolvedValueOnce(res([]))
    const o = opts()
    const { result, rerender } = renderHook(
      (p: UseMessageNavigationOptions) => useMessageNavigation(p),
      { initialProps: o },
    )

    act(() => { result.current.goNext() })

    await waitFor(() => expect(result.current.nextDisabled).toBe(true))
    expect(o.onSelectMessage).not.toHaveBeenCalled()
    expect(result.current.prevDisabled).toBe(false)

    rerender({ ...o, selectedMessage: selected(11) })
    await waitFor(() => expect(result.current.nextDisabled).toBe(false))
  })

  it('ignores presses while a navigation request is in flight', async () => {
    let resolve!: (v: StreamPage) => void
    api.getMessages.mockReturnValueOnce(new Promise((r) => { resolve = r }))
    const o = opts()
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goNext() })
    act(() => { result.current.goNext() })
    act(() => { result.current.goPrev() })

    await act(async () => { resolve(res([9])) })
    expect(api.getMessages).toHaveBeenCalledTimes(1)
  })

  it('marks edge without an API call when the older step would be start_seq 0', async () => {
    const o = opts({ selectedMessage: selected(1) })
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goNext() })

    await waitFor(() => expect(result.current.nextDisabled).toBe(true))
    expect(api.getMessages).not.toHaveBeenCalled()
  })

  it('cannot navigate from a message without a sequence (live core_nats)', () => {
    const o = opts({
      selectedMessage: { ...selected(5), id: 'live-abc', sequence: undefined, isLive: true },
    })
    const { result } = renderHook(() => useMessageNavigation(o))

    expect(result.current.canNavigate).toBe(false)
    expect(result.current.prevDisabled).toBe(true)
    expect(result.current.nextDisabled).toBe(true)

    act(() => { result.current.goNext() })
    expect(api.getMessages).not.toHaveBeenCalled()
  })

  it('drops the result when the selection changed while the request was in flight', async () => {
    let resolve!: (v: StreamPage) => void
    api.getMessages.mockReturnValueOnce(new Promise((r) => { resolve = r }))
    const o = opts()
    const { result, rerender } = renderHook(
      (p: UseMessageNavigationOptions) => useMessageNavigation(p),
      { initialProps: o },
    )

    act(() => { result.current.goNext() })
    rerender({ ...o, selectedMessage: selected(42) }) // user clicked another row

    await act(async () => { resolve(res([9])) })
    expect(o.onSelectMessage).not.toHaveBeenCalled()
  })

  it('ArrowDown on the document navigates when keyboard is enabled', async () => {
    api.getMessages.mockResolvedValueOnce(res([9]))
    const o = opts({ keyboardEnabled: true })
    renderHook(() => useMessageNavigation(o))

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    })

    await waitFor(() => expect(o.onSelectMessage).toHaveBeenCalled())
  })

  it('ignores arrows typed into editable elements', () => {
    const o = opts({ keyboardEnabled: true })
    renderHook(() => useMessageNavigation(o))

    const input = document.createElement('input')
    document.body.appendChild(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))

    expect(api.getMessages).not.toHaveBeenCalled()
    input.remove()
  })

  it('does not listen when keyboardEnabled is false', () => {
    const o = opts({ keyboardEnabled: false })
    renderHook(() => useMessageNavigation(o))

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))

    expect(api.getMessages).not.toHaveBeenCalled()
  })
})

describe('useMessageNavigation over search matches', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('steps to the neighbouring match in list order, not the next stored message', async () => {
    api.getMessage.mockResolvedValueOnce(msg(40))
    const o = opts({ selectedMessage: selected(90), navQuery: { direction: 'backward', sequences: [120, 90, 40] } })
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goNext() })

    await waitFor(() => expect(o.onSelectMessage).toHaveBeenCalledWith(expect.objectContaining({ sequence: 40 })))
    expect(api.getMessage).toHaveBeenCalledWith('conn-1', 'ORDERS', 40, expect.any(AbortSignal))
    expect(api.getMessages).not.toHaveBeenCalled()
  })

  it('stops at the first and the last match', async () => {
    const o = opts({ selectedMessage: selected(120), navQuery: { direction: 'backward', sequences: [120, 90] } })
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goPrev() })

    await waitFor(() => expect(result.current.prevDisabled).toBe(true))
    expect(api.getMessage).not.toHaveBeenCalled()
  })

  it('goes to the nearest match from a message that is not one', async () => {
    api.getMessage.mockResolvedValueOnce(msg(40))
    const o = opts({ selectedMessage: selected(60), navQuery: { direction: 'backward', sequences: [120, 90, 40] } })
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goNext() })

    await waitFor(() => expect(o.onSelectMessage).toHaveBeenCalledWith(expect.objectContaining({ sequence: 40 })))
    expect(api.getMessage).toHaveBeenCalledWith('conn-1', 'ORDERS', 40, expect.any(AbortSignal))
  })

  it('opens the last edge again when more matches arrive', async () => {
    const o = opts({ selectedMessage: selected(90), navQuery: { direction: 'backward', sequences: [120, 90] } })
    const { result, rerender } = renderHook((props: UseMessageNavigationOptions) => useMessageNavigation(props), { initialProps: o })
    act(() => { result.current.goNext() })
    await waitFor(() => expect(result.current.nextDisabled).toBe(true))

    rerender({ ...o, navQuery: { direction: 'backward', sequences: [120, 90, 40] } })

    expect(result.current.nextDisabled).toBe(false)
  })

  it('steps past a match deleted since the search', async () => {
    api.getMessage.mockRejectedValueOnce(new ConnectError('message not found', Code.NotFound)).mockResolvedValueOnce(msg(10))
    const o = opts({ selectedMessage: selected(90), navQuery: { direction: 'backward', sequences: [90, 40, 10] } })
    const { result } = renderHook(() => useMessageNavigation(o))

    act(() => { result.current.goNext() })

    await waitFor(() => expect(o.onSelectMessage).toHaveBeenCalledWith(expect.objectContaining({ sequence: 10 })))
    expect(api.getMessage).toHaveBeenNthCalledWith(1, 'conn-1', 'ORDERS', 40, expect.any(AbortSignal))
    expect(api.getMessage).toHaveBeenNthCalledWith(2, 'conn-1', 'ORDERS', 10, expect.any(AbortSignal))
  })
})
