import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@/test/utils'
import { dropConnectionDrafts } from '@/stores/drafts/draftStore'
import { unsentMessages } from '@/stores/drafts/publishDraft'
import PublishHistory from './PublishHistory'

const { listPublishHistory } = vi.hoisted(() => ({ listPublishHistory: vi.fn() }))
vi.mock('@/api/grpc/clients', async (importOriginal) => ({ ...(await importOriginal<object>()), historyClient: { listPublishHistory } }))

const LARGEST_PAGE = 20
/** Answers as the server does: the newest first, a page no larger than it likes, and a token while there is more. */
const serve = (stored: number) =>
  listPublishHistory.mockImplementation(async ({ pageSize, pageToken }: { pageSize: number; pageToken: string }) => {
    const from = Number(pageToken || 0)
    const to = Math.min(stored, from + Math.min(pageSize, LARGEST_PAGE))
    return {
      entries: Array.from({ length: to - from }, (_, i) => ({
        id: `e${stored - from - i}`, connectionId: 'c1', stream: 'ORDERS', subject: `orders.n${stored - from - i}`, encodingType: 'json',
        payloadJson: '{}', payloadSize: 2, success: true, headers: [],
      })),
      nextPageToken: to < stored ? String(to) : undefined,
    }
  })
const extent = () => screen.getByTestId('history-extent')

describe('PublishHistory', () => {
  beforeEach(() => {
    listPublishHistory.mockReset()
    dropConnectionDrafts('c1')
  })

  it('shows the newest entries and gets the older ones on request', async () => {
    serve(50)
    render(<PublishHistory streamName="ORDERS" connectionId="c1" />)
    await waitFor(() => expect(extent()).toHaveTextContent('These are the 20 newest entries.'))
    expect(screen.queryByText('orders.n1')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Show older ones' }))
    expect(extent()).toHaveTextContent('Loading the older entries')
    expect(screen.getByText('orders.n50')).toBeInTheDocument()
    expect(await screen.findByText('orders.n1')).toBeInTheDocument()
    expect(extent()).toHaveTextContent('keeps the last 1,000 messages')
  })

  it('searches the entries that are not on screen too', async () => {
    serve(50)
    render(<PublishHistory streamName="ORDERS" connectionId="c1" />)
    await screen.findByText('orders.n50')

    fireEvent.change(screen.getByLabelText('Search history'), { target: { value: 'orders.n7' } })
    expect(screen.queryByText('No matching entries')).not.toBeInTheDocument()
    expect(await screen.findByText('orders.n7')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Search history'), { target: { value: 'nothing' } })
    expect(await screen.findByText('No matching entries')).toBeInTheDocument()
  })

  it.each([
    ['json', '{"a":1,  "b":2}', '{"a":1,  "b":2}'],
    ['protobuf', '{"id":"1"}', '{\n  "id": "1"\n}'],
  ])('loads a %s message back as it was sent', async (encodingType, payloadJson, loaded) => {
    const entry = { id: 'e1', connectionId: 'c1', stream: 'ORDERS', subject: 'orders.a', subjectPattern: 'orders.*', encodingType, payloadJson, payloadSize: 1, success: true, headers: [] }
    listPublishHistory.mockResolvedValue({ entries: [entry] })
    render(<PublishHistory streamName="ORDERS" connectionId="c1" />)
    fireEvent.click(await screen.findByText('orders.a'))
    fireEvent.click(screen.getByTestId('history-load-into-form'))
    expect(unsentMessages('c1')).toMatchObject([{ pattern: 'orders.*', message: { messageJson: loaded, wildcards: ['a'] } }])
  })

  it('offers nothing older when it shows everything', async () => {
    serve(3)
    render(<PublishHistory streamName="ORDERS" connectionId="c1" />)
    await screen.findByText('orders.n1')
    expect(screen.queryByRole('button', { name: 'Show older ones' })).not.toBeInTheDocument()
  })
})
