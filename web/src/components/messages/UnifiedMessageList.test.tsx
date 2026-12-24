import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { useLayoutEffect, type ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { create, toBinary } from '@bufbuild/protobuf'
import { ErrorInfoSchema } from '@/gen/google/rpc/error_details_pb'
import { LiveBatchSchema, LiveCountersSchema, LiveStartedSchema } from '@/gen/services/grpc/nats/v1/live/nats_live_service_pb'
import { act, render as renderWithClient, screen, fireEvent, waitFor } from '@/test/utils'
import type { DeletedMessage } from '@/types/messages'
import type { Message, StreamDetail } from '@/types/nats'

const { fixtures } = vi.hoisted(() => ({
  fixtures: {
    defaultViewMode: 'history',
    preferredRate: 0,
    messagesError: null as unknown,
    messagesData: { messages: [], has_more: false, next_seq: 0 } as unknown,
    stream: {
      name: 'ORDERS_WORKQUEUE',
      subjects: ['orders.>'],
      messages: 0,
      bytes: 0,
      consumer_count: 0,
      created: 0,
      config: { name: 'ORDERS', retention: 'workqueue', max_msgs: -1, max_bytes: -1, max_age: 0 },
      state: { messages: 0, bytes: 0, first_seq: 0, last_seq: 0, first_ts: 0, last_ts: 0 },
      consumers: [],
    } satisfies StreamDetail,
  },
}))

vi.mock('@/api/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/streams')>()),
  getStreamDetail: () => Promise.resolve(fixtures.stream),
}))

vi.mock('@/api/messages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/messages')>()),
  getMessages: vi.fn(() => (fixtures.messagesError ? Promise.reject(fixtures.messagesError) : Promise.resolve(fixtures.messagesData))),
  searchMessages: vi.fn(async function* () {
    yield { kind: 'matches', messages: [{ sequence: 41, subject: 'orders.paid', timestamp: 0, data_base64: '', data_size: 0, content_type: 'text' }] }
    yield { kind: 'done', done: { scanned: 120, matched: 1, reason: 'complete', range_first: 1n, range_last: 120n } }
  }),
}))

// The feeds are fed by the tests.
vi.mock('@/contexts/live/application/liveLink', () => ({
  LiveLink: class {
    close() {}
    connect() {}
  },
}))

vi.mock('@/contexts/settings', () => ({
  useDisplayPreferences: () => ({
    density: 'comfortable',
    defaultViewMode: fixtures.defaultViewMode,
    timestampFormat: 'relative',
    jsonIndentSize: 2,
    autoScrollLive: true,
  }),
  useMessagesPolicy: () => ({
    fetchMethod: 'consumer',
    defaultPageSize: 50,
    defaultDirection: 'backward',
    maxPayloadBytesInList: 65536,
    defaultExportFormat: 'json',
    exportRangeLimit: 50000,
  }),
  useLivePolicy: () => ({ maxDisplayRate: fixtures.preferredRate }),
  useSettings: () => ({ isSuccess: true, data: {} }),
}))

import { getMessages, searchMessages } from '@/api/messages'
import { streamFeed } from '@/contexts/live'
import UnifiedMessageList from './UnifiedMessageList'

function workQueueConsumerError(): ConnectError {
  const err = new ConnectError('cannot create read consumer on WorkQueue stream', Code.FailedPrecondition)
  err.details = [{
    type: ErrorInfoSchema.typeName,
    value: toBinary(ErrorInfoSchema, create(ErrorInfoSchema, { reason: 'NATS_WORKQUEUE_CONSUMER_NOT_ALLOWED' })),
  }]
  return err
}

function streamNotFoundError(): ConnectError {
  const err = new ConnectError('stream not found', Code.NotFound)
  err.details = [{
    type: ErrorInfoSchema.typeName,
    value: toBinary(ErrorInfoSchema, create(ErrorInfoSchema, { reason: 'NATS_STREAM_NOT_FOUND' })),
  }]
  return err
}

const inRouter = (ui: ReactElement) => <MemoryRouter initialEntries={['/c/conn-1/streams/S/messages']}>{ui}</MemoryRouter>

function render(ui: ReactElement) {
  const view = renderWithClient(inRouter(ui))
  return { ...view, rerender: (next: ReactElement) => view.rerender(inRouter(next)) }
}

const message = (sequence: number, timestamp = 0): Message => ({
  sequence, timestamp, subject: `orders.${sequence}`, data_base64: '', data_size: 0, content_type: 'text',
})

let scopes = 0

function renderList(scope = { connectionId: 'conn-1', streamName: `ORDERS_WORKQUEUE-${++scopes}` }) {
  return render(
    <UnifiedMessageList
      scope={scope}
      streamName="ORDERS_WORKQUEUE"
      connectionId="conn-1"
      onSelectMessage={() => {}}
    />,
  )
}

afterEach(() => {
  fixtures.defaultViewMode = 'history'
  fixtures.messagesData = { messages: [], has_more: false, next_seq: 0 }
  fixtures.messagesError = null
  fixtures.preferredRate = 0
})

describe('UnifiedMessageList paging', () => {
  it('offers older messages when a page came back empty but more remain', async () => {
    fixtures.messagesData = { messages: [], has_more: true, next_seq: 4999 }
    renderList()
    expect(await screen.findByTestId('load-more')).toBeInTheDocument()
    expect(screen.getByText(/older messages remain/)).toBeInTheDocument()
  })

  it('reads the list again when somebody comes back to the stream', async () => {
    fixtures.messagesData = { messages: [message(93)], has_more: false, next_seq: 0 }
    const scope = { connectionId: 'conn-1', streamName: 'BACK_AGAIN' }
    const page = (isOpen: boolean) => (isOpen ? <UnifiedMessageList scope={scope} streamName="S" connectionId="conn-1" onSelectMessage={() => {}} /> : <p>elsewhere</p>)
    const view = render(page(true))
    expect(await screen.findByText('1 message')).toBeInTheDocument()

    view.rerender(page(false))
    fixtures.messagesData = { messages: [message(94), message(93)], has_more: false, next_seq: 0 }
    view.rerender(page(true))

    expect(await screen.findByText('2 messages')).toBeInTheDocument()
  })
})

describe('UnifiedMessageList filters', () => {
  it('searches when the list starts at a sequence and at a time', async () => {
    const scope = { connectionId: 'conn-1', streamName: 'BOTH_STARTS' }
    renderList(scope)
    fireEvent.click(screen.getByRole('button', { name: /filters/i }))
    fireEvent.change(screen.getByLabelText('Start Sequence'), { target: { value: '500' } })
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-12-23' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() => expect(vi.mocked(searchMessages)).toHaveBeenLastCalledWith(
      'ORDERS_WORKQUEUE',
      expect.objectContaining({ direction: 'forward', from_seq: 500, from_time: new Date('2026-12-23T00:00').getTime() }),
      expect.any(AbortSignal),
    ))
  })

  it('says why filters that fit no more find nothing, and does not search', async () => {
    const scope = { connectionId: 'conn-1', streamName: 'NO_START' }
    renderList(scope)
    fireEvent.click(screen.getByRole('button', { name: /filters/i }))
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-12-23' } })
    fireEvent.change(screen.getByLabelText('Start Sequence'), { target: { value: '100' } })
    fireEvent.change(screen.getByLabelText('Stop at Sequence'), { target: { value: '500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(screen.getByTestId('search-status')).toBeInTheDocument())
    vi.mocked(searchMessages).mockClear()

    fireEvent.click(screen.getByRole('button', { name: /remove from filter|remove from$/i }))

    expect(screen.getByTestId('filter-problem')).toHaveTextContent('The list goes from new to old, so it stops at 100 or below.')
    expect(searchMessages).not.toHaveBeenCalled()
  })
})

describe('UnifiedMessageList realtime', () => {
  const feed = () => streamFeed('conn-1', 'ORDERS_WORKQUEUE')
  const come = (numbers: number[], counters: { received: number; skipped?: number; filtered?: number }) =>
    act(() => {
      feed().batch(
        create(LiveBatchSchema, {
          entries: numbers.map((n) => ({ entry: { case: 'message' as const, value: { sequence: BigInt(n), subject: `orders.${n}` } } })),
          counters: create(LiveCountersSchema, {
            received: BigInt(counters.received),
            skipped: BigInt(counters.skipped ?? 0),
            filtered: BigInt(counters.filtered ?? 0),
            sequence: BigInt(numbers.at(-1) ?? 0),
          }),
        }),
      )
      vi.advanceTimersByTime(60)
    })

  beforeEach(() => {
    vi.useFakeTimers()
    fixtures.messagesError = null
    fixtures.defaultViewMode = 'realtime'
    fixtures.preferredRate = 7
    feed().clear()
    if (feed().getState().paused) feed().resume()
    act(() => feed().started(create(LiveStartedSchema, { nextSequence: 1n })))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('accounts for every message', () => {
    renderList()
    come([1], { received: 5000, skipped: 4321, filtered: 600 })

    expect(screen.getByTestId('feed-counts')).toHaveTextContent('5,000 messages received · 600 hidden by the filter · 4,321 skipped · 79 shown')
  })

  it('keeps its display rate when the preference changes elsewhere, and does not write the preference', () => {
    const scope = { connectionId: 'conn-1', streamName: 'RATE' }
    const list = <UnifiedMessageList scope={scope} streamName="ORDERS_WORKQUEUE" connectionId="conn-1" onSelectMessage={() => {}} />
    const { rerender } = render(list)
    const rate = () => screen.getByRole('combobox', { name: 'Display rate' })
    expect(rate()).toHaveTextContent('7 msg/s')

    fixtures.preferredRate = 1
    rerender(<UnifiedMessageList scope={scope} streamName="ORDERS_WORKQUEUE" connectionId="conn-1" onSelectMessage={() => {}} deletedMessage={null} />)
    expect(rate()).toHaveTextContent('7 msg/s')

    fireEvent.click(rate())
    fireEvent.click(screen.getByRole('option', { name: 'No limit' }))
    expect(rate()).toHaveTextContent('No limit')
    fireEvent.click(rate())
    expect(screen.getByRole('option', { name: '1 msg/s' })).toBeInTheDocument()
  })

  it('has its messages again after another tab of the stream was open', () => {
    const scope = { connectionId: 'conn-1', streamName: 'BACK' }
    const first = renderList(scope)
    come([1, 2, 3], { received: 3 })
    first.unmount()

    renderList(scope)

    expect(screen.getByText('3 messages')).toBeInTheDocument()
  })

  it('says how many messages wait while paused', () => {
    renderList()
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    come([1, 2, 3], { received: 3 })

    expect(screen.getByText('3 messages came meanwhile. Press Resume to see them.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Resume (+3)' }))
    expect(screen.getByText('3 messages')).toBeInTheDocument()
  })
})

describe('UnifiedMessageList view state', () => {
  it('keeps the applied filters when the tab is opened again', async () => {
    fixtures.messagesError = null
    const scope = { connectionId: 'conn-1', streamName: 'KEEP' }
    const first = renderList(scope)
    fireEvent.click(screen.getByRole('button', { name: /filters/i }))
    fireEvent.change(screen.getByLabelText(/payload search/i), { target: { value: 'needle' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    first.unmount()

    renderList(scope)

    await waitFor(() => expect(screen.getByTestId('search-status')).toBeInTheDocument())
  })

  it('opens in the default view mode from its first frame', () => {
    fixtures.messagesError = null
    fixtures.defaultViewMode = 'realtime'
    const frames: string[] = []
    function Frame() {
      useLayoutEffect(() => {
        frames.push(document.body.textContent ?? '')
      })
      return null
    }

    render(
      <>
        <UnifiedMessageList
          scope={{ connectionId: 'conn-1', streamName: 'LIVE' }}
          streamName="ORDERS_WORKQUEUE"
          connectionId="conn-1"
          onSelectMessage={() => {}}
        />
        <Frame />
      </>,
    )

    expect(frames[0]).toContain('Clear')
  })
})

describe('UnifiedMessageList WorkQueue history error banner', () => {
  it('suppresses the red alert for the expected WorkQueue consumer rejection and shows only the amber warning', async () => {
    fixtures.messagesError = workQueueConsumerError()
    renderList()

    expect(await screen.findByText(/WorkQueue stream:/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('still shows the red alert for an unrelated history error', async () => {
    fixtures.messagesError = streamNotFoundError()
    renderList()

    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('Stream not found')).toBeInTheDocument()
    expect(await screen.findByText(/WorkQueue stream:/)).toBeInTheDocument()
  })
})

describe('UnifiedMessageList search', () => {
  it('searches the whole stream on the server once a text filter is applied', async () => {
    fixtures.messagesError = null
    renderList()

    fireEvent.click(screen.getByRole('button', { name: /filters/i }))
    fireEvent.change(screen.getByLabelText(/payload search/i), { target: { value: 'needle' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() => expect(screen.getByTestId('search-status')).toHaveTextContent('120 messages read · 1 found'))
    expect(vi.mocked(searchMessages)).toHaveBeenCalledWith(
      'ORDERS_WORKQUEUE',
      expect.objectContaining({ connection_id: 'conn-1', text: 'needle', direction: 'backward' }),
      expect.any(AbortSignal),
    )
    expect(screen.queryByTestId('search-empty')).not.toBeInTheDocument()
  })

  it('takes a deleted message out of the results', async () => {
    fixtures.messagesError = null
    const scope = { connectionId: 'conn-1', streamName: `ORDERS_WORKQUEUE-${++scopes}` }
    const list = (deletedMessage: DeletedMessage | null) => (
      <UnifiedMessageList scope={scope} streamName="ORDERS_WORKQUEUE" connectionId="conn-1" onSelectMessage={() => {}} deletedMessage={deletedMessage} />
    )
    const { rerender } = render(list(null))
    fireEvent.click(screen.getByRole('button', { name: /filters/i }))
    fireEvent.change(screen.getByLabelText(/payload search/i), { target: { value: 'needle' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(screen.getByTestId('search-status')).toHaveTextContent('1 found'))

    rerender(list({ connectionId: 'conn-1', streamName: 'OTHER', sequence: 41 }))
    expect(screen.queryByTestId('search-empty')).not.toBeInTheDocument()

    rerender(list({ connectionId: 'conn-1', streamName: 'ORDERS_WORKQUEUE', sequence: 41 }))
    expect(screen.getByTestId('search-empty')).toBeInTheDocument()
  })
})

describe('UnifiedMessageList search states', () => {
  const applySearch = () => {
    fireEvent.click(screen.getByRole('button', { name: /filters/i }))
    fireEvent.change(screen.getByLabelText(/payload search/i), { target: { value: 'needle' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  }

  it('stops reading the page as soon as a search is applied', async () => {
    renderList()
    applySearch()
    await waitFor(() => expect(screen.getByTestId('search-status')).toBeInTheDocument())
    vi.mocked(getMessages).mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(getMessages).not.toHaveBeenCalled()
  })

  it('hides a list error from before the search', async () => {
    fixtures.messagesError = streamNotFoundError()
    renderList()

    applySearch()

    await waitFor(() => expect(screen.getByTestId('search-status')).toBeInTheDocument())
    expect(screen.queryByText('Stream not found')).not.toBeInTheDocument()
  })

  it('says plainly that nothing matched once the whole range was searched', async () => {
    fixtures.messagesError = null
    vi.mocked(searchMessages).mockImplementationOnce(async function* () {
      yield { kind: 'done', done: { scanned: 120, matched: 0, reason: 'complete', range_first: 1n, range_last: 120n } }
    })
    renderList()

    applySearch()

    await waitFor(() => expect(screen.getByTestId('search-empty')).toHaveTextContent(/^No message matched\.$/))
  })
})
