import { describe, it, expect, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import type { SavedConnection } from '@/api/connections'
import { createTestQueryClient, render, screen } from '@/test/utils'
import { StreamConfirmDialog } from './StreamConfirmDialog'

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
        <StreamConfirmDialog type={type} streamName="ORDERS" onCancel={vi.fn()} onConfirm={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('StreamConfirmDialog', () => {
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
