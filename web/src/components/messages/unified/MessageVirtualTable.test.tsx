import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ComponentProps } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@/test/utils'
import type { Message } from '@/types/nats'
import type { FeedGap, FeedRow, LiveMessage } from '@/contexts/live'

const scrollToIndex = vi.fn()
/** The rows on screen; every row unless a test narrows it. */
const view = vi.hoisted(() => ({ from: 0, to: Infinity, scrollOffset: 0 }))
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ index, start: index * 52, size: 52, key: index })).filter(
        ({ index }) => index >= view.from && index < view.to,
      ),
    get scrollOffset() {
      return view.scrollOffset
    },
    getTotalSize: () => count * 52,
    scrollToIndex,
    measure: () => {},
  }),
}))

import { createBookmark } from '@/api/bookmarks'
import { MessageVirtualTable } from './MessageVirtualTable'

vi.mock('@/api/bookmarks', () => ({ listBookmarks: vi.fn(() => Promise.resolve([])), createBookmark: vi.fn(() => new Promise(() => {})), deleteBookmark: vi.fn() }))

function backwardMessages(): Message[] {
  return Array.from({ length: 20 }, (_, i) => {
    const sequence = 20 - i
    return {
      sequence,
      subject: `TEST.subject.${sequence}`,
      timestamp: 1_700_000_000_000 + sequence,
      data_base64: '',
      data_size: 10,
      content_type: 'json' as const,
    }
  })
}

function renderTable(selectedMessageId: string | null) {
  const messages = backwardMessages()
  return render(
    <MessageVirtualTable
      messages={messages}
      mode="history"
      selectedMessageId={selectedMessageId}
      newMessageIds={new Set()}
      compareMode={false}
      isCompareSelected={() => false}
      compact={false}
      streamName="TEST"
      connectionId={null}
      timestampFormat="relative"
      autoScroll={false}
      onSelectHistory={() => {}}
      onSelectLive={() => {}}
      onCompareSelect={() => {}}
    />,
  )
}

describe('MessageVirtualTable selection scroll-into-view', () => {
  beforeEach(() => scrollToIndex.mockClear())

  it('scrolls the selected row into view when selection changes to a loaded message', () => {
    const { rerender } = renderTable(null)
    expect(scrollToIndex).not.toHaveBeenCalled()

    rerender(
      <MessageVirtualTable
        messages={backwardMessages()}
        mode="history"
        selectedMessageId="history-11"
        newMessageIds={new Set()}
        compareMode={false}
        isCompareSelected={() => false}
        compact={false}
        streamName="TEST"
        connectionId={null}
        timestampFormat="relative"
        autoScroll={false}
        onSelectHistory={() => {}}
        onSelectLive={() => {}}
        onCompareSelect={() => {}}
      />,
    )

    expect(scrollToIndex).toHaveBeenCalledWith(9, expect.objectContaining({ align: 'auto' }))
  })

  it('does not scroll when the selected message is not in the loaded page', () => {
    const { rerender } = renderTable(null)
    scrollToIndex.mockClear()

    // Navigation stepped past the loaded window — no row to scroll to.
    rerender(
      <MessageVirtualTable
        messages={backwardMessages()}
        mode="history"
        selectedMessageId="history-9999"
        newMessageIds={new Set()}
        compareMode={false}
        isCompareSelected={() => false}
        compact={false}
        streamName="TEST"
        connectionId={null}
        timestampFormat="relative"
        autoScroll={false}
        onSelectHistory={() => {}}
        onSelectLive={() => {}}
        onCompareSelect={() => {}}
      />,
    )

    expect(scrollToIndex).not.toHaveBeenCalled()
  })
})

function liveMessages(ids: number[]): LiveMessage[] {
  return ids.map((n) => ({
    id: `live-${n}`,
    subject: `TEST.subject.${n}`,
    timestamp: 1_700_000_000_000 + n,
    data_base64: '',
    data_size: 10,
    content_type: 'json' as const,
  }))
}

const liveTable = (messages: FeedRow[], autoScroll: boolean) => (
  <MessageVirtualTable
    messages={messages}
    mode="realtime"
    selectedMessageId={null}
    newMessageIds={new Set()}
    compareMode={false}
    isCompareSelected={() => false}
    compact={false}
    streamName="TEST"
    connectionId={null}
    timestampFormat="relative"
    autoScroll={autoScroll}
    onSelectHistory={() => {}}
    onSelectLive={() => {}}
    onCompareSelect={() => {}}
  />
)

const HistoryTable = () => (
  <MessageVirtualTable
    messages={backwardMessages()}
    mode="history"
    selectedMessageId={null}
    newMessageIds={new Set()}
    compareMode={false}
    isCompareSelected={() => false}
    compact={false}
    streamName="TEST"
    connectionId={null}
    timestampFormat="relative"
    autoScroll={false}
    onSelectHistory={() => {}}
    onSelectLive={() => {}}
    onCompareSelect={() => {}}
  />
)

describe('MessageVirtualTable rows', () => {
  it('move to their new place at once instead of sliding over each other', () => {
    const { getAllByRole } = renderTable(null)
    const row = getAllByRole('row')[1]
    expect(row.className).not.toMatch(/transition-all/)
  })
})

describe('MessageVirtualTable live feed scrolled away from the top', () => {
  it.each([true, false])('keeps the rows in view still and counts what arrives above them (auto-scroll %s)', (autoScroll) => {
    const view = render(liveTable(liveMessages([3, 2, 1]), autoScroll))
    const rows = view.getByTestId('message-rows')
    rows.scrollTop = 440
    fireEvent.scroll(rows)

    view.rerender(liveTable(liveMessages([5, 4, 3, 2, 1]), autoScroll))

    expect(rows.scrollTop).toBe(440 + 2 * 52)
    expect(view.getByTestId('feed-unseen')).toHaveTextContent('2 new messages')
  })

  it('stays put at the top as well while auto-scroll is off, also after the user scrolled back up', () => {
    const view = render(liveTable(liveMessages([1]), false))
    const rows = view.getByTestId('message-rows')
    rows.scrollTop = 0
    fireEvent.scroll(rows)

    view.rerender(liveTable(liveMessages([2, 1]), false))

    expect(rows.scrollTop).toBe(52)
  })
})

describe('MessageVirtualTable live rows', () => {
  const gap: FeedGap = { id: 'gap-1', gap: 'rate', count: 99, fromSequence: 2, toSequence: 100 }

  it('says at their place how many messages are missing and why', () => {
    const [newer, older] = liveMessages([101, 1])
    render(liveTable([newer, gap, older], true))
    const rows = within(screen.getByTestId('message-rows')).getAllByRole('row')
    expect(rows[1]).toHaveTextContent('99 messages #2 to #100 skipped: over the display rate')
    expect(rows).toHaveLength(3)
  })

  it('marks a payload its preview does not tell in full', () => {
    const [whole, partly] = liveMessages([2, 1])
    const decodeNotes = { validBytes: 4, issueCount: 1, issues: [{ kind: 'wrong_type' as const, path: 'id', number: 1, wireType: 'varint' as const, size: 2, detail: 'expected string' }] }
    const table = liveTable([{ ...whole, decoded: { id: '1' } }, { ...partly, decoded: { id: null }, decodeNotes: { ...decodeNotes, status: 'partial' } }], true)
    render(<MessageVirtualTable {...table.props} showPayload />)
    const [first, second] = within(screen.getByTestId('message-rows')).getAllByRole('row')
    expect(within(first).queryByTestId('decode-mark')).toBeNull()
    expect(within(second).getByTestId('decode-mark')).toHaveTextContent('partly decoded')
    expect(within(second).getByTitle('id: expected string')).toBeInTheDocument()
  })

  it('moves over a gap with the arrow keys', () => {
    const [newer, older] = liveMessages([101, 1])
    render(liveTable([newer, gap, older], true))
    const [first, , last] = within(screen.getByTestId('message-rows')).getAllByRole('row')
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(last).toHaveFocus()
    fireEvent.keyDown(last, { key: 'ArrowUp' })
    expect(first).toHaveFocus()
  })

  it('leaves no cell out for a message without a number', () => {
    const [stored, taken] = liveMessages([2, 1])
    render(liveTable([{ ...stored, sequence: 2 }, taken], true))
    const cells = within(screen.getByTestId('message-rows')).getAllByRole('row').map((row) => within(row).getAllByRole('gridcell').map((c) => c.textContent))
    expect(cells[0].slice(1, 3)).toEqual(['2', 'TEST.subject.2'])
    expect(cells[1].slice(1, 3)).toEqual(['—', 'TEST.subject.1'])
  })

  it('shows the day of messages from before midnight, also once midnight passes', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 23, 23, 59, 59, 700) })
    try {
      const [message] = liveMessages([1])
      render(liveTable([{ ...message, timestamp: Date.now() }], true))
      expect(screen.getByText('23:59:59.700')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByText('Dec 23 23:59:59.700')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes to the newest message at once and stays there while more come', () => {
    const view = render(liveTable(liveMessages([3, 2, 1]), true))
    const rows = view.getByTestId('message-rows')
    rows.scrollTop = 440
    fireEvent.scroll(rows)
    view.rerender(liveTable(liveMessages([4, 3, 2, 1]), true))

    fireEvent.click(view.getByTestId('feed-unseen'))
    view.rerender(liveTable(liveMessages([5, 4, 3, 2, 1]), true))

    expect(rows.scrollTop).toBe(0)
    expect(view.queryByTestId('feed-unseen')).not.toBeInTheDocument()
  })
})

describe('MessageVirtualTable keyboard entry', () => {
  const tabStops = () => screen.getAllByRole('row').filter((row) => row.tabIndex === 0)

  it('has one tab stop on screen, also when the active row is scrolled away', () => {
    renderTable(null)
    expect(tabStops()).toHaveLength(1)
    expect(tabStops()[0]).toHaveTextContent('TEST.subject.20')
  })

  it('moves the tab stop to the first row in view', () => {
    Object.assign(view, { from: 8, to: 18, scrollOffset: 10 * 52 })
    renderTable(null)
    expect(tabStops()).toHaveLength(1)
    expect(tabStops()[0]).toHaveTextContent('TEST.subject.10')
    Object.assign(view, { from: 0, to: Infinity, scrollOffset: 0 })
  })
})

describe('MessageVirtualTable focus', () => {
  it('stays in the list while the row it moves to is not rendered yet', () => {
    Object.assign(view, { from: 0, to: 5 })
    const { rerender } = render(<HistoryTable />)
    const rows = screen.getAllByRole('row').filter((row) => row.tabIndex >= -1 && row.textContent?.includes('TEST'))
    act(() => rows[0].focus())
    fireEvent.keyDown(rows[0], { key: 'End' })
    expect(screen.getByTestId('message-rows')).toHaveFocus()

    Object.assign(view, { from: 15, to: 20 })
    rerender(<HistoryTable />)
    expect(document.activeElement).toHaveTextContent('TEST.subject.1')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    expect(document.activeElement).toHaveTextContent('TEST.subject.2')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(document.activeElement).toHaveTextContent('TEST.subject.1')
    Object.assign(view, { from: 0, to: Infinity })
  })
})

describe('MessageVirtualTable sequences a number cannot hold', () => {
  it('tells neighbours apart, shows every digit and offers no bookmark', () => {
    const neighbours = ['9007199254740992', '9007199254740993'].map((exact) => ({
      ...backwardMessages()[0],
      sequence: Number(exact),
      exact_sequence: exact,
    }))
    const select = vi.fn()
    render(
      <MessageVirtualTable
        messages={neighbours}
        mode="history"
        selectedMessageId="history-9007199254740993"
        newMessageIds={new Set()}
        compareMode={false}
        isCompareSelected={() => false}
        compact={false}
        streamName="TEST"
        connectionId="conn-1"
        timestampFormat="relative"
        autoScroll={false}
        onSelectHistory={select}
        onSelectLive={() => {}}
        onCompareSelect={() => {}}
      />,
    )

    expect(screen.getByRole('row', { selected: true })).toHaveTextContent('9007199254740993')
    expect(screen.queryByRole('button', { name: /bookmark/i })).toBeNull()
    fireEvent.click(screen.getByText('9007199254740992'))
    expect(select).toHaveBeenCalledWith(neighbours[0])
  })
})

describe('MessageVirtualTable history rows', () => {
  const table = (change: Partial<ComponentProps<typeof MessageVirtualTable>> = {}) => {
    const { props } = liveTable([], false)
    return <MessageVirtualTable {...props} messages={backwardMessages()} mode="history" connectionId="conn-1" {...change} />
  }
  const rowOf = (sequence: number) => screen.getByText(`TEST.subject.${sequence}`).closest<HTMLElement>('[role="row"]')!

  it('bookmarks with the B key in any keyboard layout, once however long it is held', async () => {
    render(table())
    fireEvent.keyDown(rowOf(18), { key: 'и', code: 'KeyB' })
    fireEvent.keyDown(rowOf(18), { key: 'и', code: 'KeyB', repeat: true })
    fireEvent.keyDown(rowOf(17), { key: 'b', code: 'KeyB', ctrlKey: true })
    await waitFor(() => expect(createBookmark).toHaveBeenCalledTimes(1))
    expect(createBookmark).toHaveBeenCalledWith('conn-1', { streamName: 'TEST', sequence: 18, timestamp: 1_700_000_000_018 })
  })

  it('moves the open details with the arrow keys, and only the focus while none are open', () => {
    const onSelectHistory = vi.fn()
    const view = render(table({ onSelectHistory }))
    fireEvent.keyDown(rowOf(20), { key: 'ArrowDown' })
    expect(onSelectHistory).not.toHaveBeenCalled()

    view.rerender(table({ onSelectHistory, selectedMessageId: 'history-19' }))
    fireEvent.keyDown(rowOf(19), { key: 'ArrowDown' })
    expect(onSelectHistory).toHaveBeenCalledWith(expect.objectContaining({ sequence: 18 }))
  })

  it('reads more rows when the arrows go past the last one, and goes on to the first of them', () => {
    const onSelectHistory = vi.fn()
    const onStepPastEnd = vi.fn()
    const all = backwardMessages()
    const props = { onSelectHistory, onStepPastEnd, selectedMessageId: 'history-11' }
    const view = render(table({ ...props, messages: all.slice(0, 10) }))
    fireEvent.keyDown(rowOf(11), { key: 'End' })
    fireEvent.keyDown(rowOf(11), { key: 'ArrowDown' })
    expect(onStepPastEnd).toHaveBeenCalledTimes(1)
    view.rerender(table({ ...props, messages: all }))
    expect(onSelectHistory).toHaveBeenLastCalledWith(expect.objectContaining({ sequence: 10 }))
  })

  it('lets the relative time go on', () => {
    vi.useFakeTimers({ now: 1_700_000_000_000 + 1_000 })
    try {
      render(table({ messages: backwardMessages().slice(0, 1) }))
      expect(screen.getByText('0s ago')).toBeInTheDocument()
      act(() => vi.advanceTimersByTime(90_000))
      expect(screen.getByText('1m ago')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not scroll to a selection its list has scrolled to before', () => {
    scrollToIndex.mockClear()
    render(table({ selectedMessageId: 'history-11', scrolledFor: { current: 'history-11' } }))
    expect(scrollToIndex).not.toHaveBeenCalled()
  })
})
