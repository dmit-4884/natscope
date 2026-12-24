import { beforeEach, describe, it, expect, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import type { SavedConnection } from '@/api/connections'
import { createTestQueryClient, fireEvent, render, screen, waitFor } from '@/test/utils'
const loss = vi.hoisted(() => ({ countPurge: vi.fn(), getStreamRelations: vi.fn() }))
vi.mock('@/api/management', async (original) => ({ ...(await original<object>()), countPurge: loss.countPurge }))
vi.mock('@/api/streams', async (original) => ({ ...(await original<object>()), getStreamRelations: loss.getStreamRelations }))

import { StreamConfirmDialog } from './StreamConfirmDialog'

const stream = {
  name: 'ORDERS',
  consumer_count: 3,
  state: { messages: 1200, bytes: 2048, first_seq: 1, last_seq: 1200, first_ts: 0, last_ts: 0 },
}

const prod: SavedConnection = {
  id: 'conn-1', name: 'eu', urls: ['nats://eu:4222'], readOnly: false, label: { text: 'PROD', color: 'red' }, createdAt: 0, updatedAt: 0,
}

function renderDialog(type: 'seal' | 'delete' | 'purge') {
  const client = createTestQueryClient()
  client.setQueryDefaults(['connections'], { queryFn: () => [prod], gcTime: Infinity })
  client.setQueryData(['connections'], [prod])
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/c/conn-1/streams/ORDERS/config']}>
        <StreamConfirmDialog type={type} connectionId="conn-1" stream={stream} onCancel={vi.fn()} onConfirm={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('StreamConfirmDialog', () => {
  beforeEach(() => {
    loss.countPurge.mockReset().mockResolvedValue(1200)
    loss.getStreamRelations.mockReset().mockResolvedValue({ nodes: [], edges: [] })
  })

  it('says what goes with a deleted stream and who copies from it', async () => {
    loss.getStreamRelations.mockResolvedValue({
      nodes: [],
      edges: [{ kind: 'mirror', from: 'ORDERS', to: 'COPY' }, { kind: 'source', from: 'OTHER', to: 'ORDERS' }],
    })
    renderDialog('delete')
    expect(await screen.findByText('COPY')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveTextContent('1,200 messages (2.00 KB) and 3 consumers')
  })

  it('counts what a purge deletes, for every change of its options', async () => {
    renderDialog('purge')
    await waitFor(() => expect(screen.getByTestId('purge-count')).toHaveTextContent('deletes all 1,200 messages'))

    loss.countPurge.mockResolvedValue(0)
    fireEvent.change(screen.getByLabelText('Subject filter'), { target: { value: 'orders.typo' } })
    await waitFor(() => expect(screen.getByTestId('purge-count')).toHaveTextContent('Nothing matches'))
    expect(loss.countPurge.mock.lastCall?.[2]).toEqual({ filter: 'orders.typo' })
  })

  it('says that the number is unknown when it cannot be counted', async () => {
    loss.countPurge.mockRejectedValue(new Error('no answer'))
    renderDialog('purge')
    await waitFor(() => expect(screen.getByTestId('purge-count')).toHaveTextContent('How many is unknown: no answer'))
  })

  it.each(['seal', 'delete', 'purge'] as const)('names the connection the %s goes to', (type) => {
    renderDialog(type)
    expect(screen.getByTestId('connection-target')).toHaveTextContent('Connection eu PROD nats://eu:4222'.replace(/ /g, ''))
  })

  it.each([
    ['seal', 'Seal stream'],
    ['delete', 'Delete stream'],
    ['purge', 'Purge stream'],
  ] as const)('labels the %s confirm button so it differs from the page action', (type, label) => {
    renderDialog(type)
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: new RegExp(`^${type}$`, 'i') })).not.toBeInTheDocument()
  })
})
