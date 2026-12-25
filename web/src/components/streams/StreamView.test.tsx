import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Code, ConnectError } from '@connectrpc/connect'
import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { dropConnectionDrafts } from '@/stores/drafts/draftStore'
import { loadPublishDraft } from '@/stores/drafts/publishDraft'
import { createTestQueryClient } from '@/test/utils'

const detail = vi.hoisted(() => ({ data: undefined as unknown, error: null as unknown }))

vi.mock('@/contexts/streams', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/streams')>()),
  useStreamDetail: () => detail,
  useStreamRelations: () => ({}),
  useConsumers: () => ({}),
}))
vi.mock('./useLinkedMessage', () => ({ useLinkedMessage: () => {} }))
vi.mock('../messages/unified/useMessageNavigation', () => ({
  useMessageNavigation: () => ({}),
}))
vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useOutletContext: () => ({ connectionId: 'c1', currentConnection: { urls: ['nats://a'] }, handleOpenMappings: vi.fn() }),
}))

import StreamView from './StreamView'

function notFound() {
  return new ConnectError('stream not found', Code.NotFound)
}

function renderView(client = createTestQueryClient(), path = '/c/conn-1/streams/ORDERS/messages') {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/c/:connectionId/streams/:streamName/*" element={<StreamView />} />
          <Route path="/c/:connectionId/streams" element={<p>streams list</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

describe('StreamView', () => {
  beforeEach(() => {
    detail.data = undefined
    detail.error = null
  })

  it('says the stream was deleted when it vanishes after loading, and refreshes the stream list', async () => {
    detail.data = { name: 'ORDERS', subjects: ['orders.>'] }
    detail.error = notFound()
    const client = createTestQueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    renderView(client)

    expect(screen.getByText('This stream was deleted')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to streams' })).toBeInTheDocument()
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['conn', 'c1', 'streams'] }))
  })

  it('leads back to a message that waits for the deleted stream', () => {
    detail.error = notFound()
    loadPublishDraft({ connectionId: 'c1', streamName: 'ORDERS' }, 'orders.new', { messageJson: '{"typed":1}' })

    renderView()
    fireEvent.click(screen.getByRole('link', { name: 'Open your unsent message' }))

    expect(screen.getByTestId('stream-tabs')).toBeInTheDocument()
    expect(screen.queryByText('Stream "ORDERS" not found')).not.toBeInTheDocument()
    dropConnectionDrafts('c1')
  })

  it('opens a stream whose name contains a percent sign', () => {
    detail.data = { name: 'PCT%RATE', subjects: ['pct.>'] }

    renderView(undefined, '/c/conn-1/streams/PCT%25RATE/messages')

    expect(screen.getByRole('heading', { name: 'Stream: PCT%RATE' })).toBeInTheDocument()
  })

  it('keeps the plain not-found wording for a stream that never loaded', () => {
    detail.error = notFound()

    renderView()

    expect(screen.getByText('Stream "ORDERS" not found')).toBeInTheDocument()
  })
})
