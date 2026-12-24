import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { render, screen, fireEvent } from '@/test/utils'
import * as connectionsApi from '@/api/connections'
import ConnectionSelector from './ConnectionSelector'

vi.mock('@/utils/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock('@/api/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof connectionsApi>()),
  getConnections: vi.fn(),
  testConnection: vi.fn(),
}))

const last = vi.hoisted(() => ({ id: null as string | null }))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  lastConnectionId: () => last.id,
}))

const api = vi.mocked(connectionsApi)

function StateOfPage() {
  return <p>{JSON.stringify(useLocation().state)}</p>
}

describe('ConnectionSelector', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    last.id = null
    api.getConnections.mockResolvedValue([])
    api.testConnection.mockResolvedValue({ success: true, servers: [] } as unknown as connectionsApi.TestConnectionResponse)
  })

  const prod: connectionsApi.SavedConnection = {
    id: 'prod', name: 'prod', urls: ['nats://prod:4222'], readOnly: false, createdAt: 0, updatedAt: 0,
  }

  function renderHome(state?: object) {
    api.getConnections.mockResolvedValue([prod])
    render(
      <MemoryRouter initialEntries={[{ pathname: '/', state }]}>
        <Routes>
          <Route path="/" element={<ConnectionSelector />} />
          <Route path="/c/prod/streams" element={<p>streams page</p>} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it('shows nothing while it goes on to the last connection', async () => {
    last.id = 'prod'
    renderHome()

    expect(screen.queryByText('Connect to your NATS server to get started')).not.toBeInTheDocument()
    expect(await screen.findByText('streams page')).toBeInTheDocument()
  })

  it.each([
    ['a connection that is gone', '%%%zzz', undefined],
    ['a disconnect', 'prod', { choosing: true }],
  ])('offers the list after %s', async (_why, id, state) => {
    last.id = id
    renderHome(state)

    expect(await screen.findByRole('button', { name: /prod/ })).toBeInTheDocument()
    expect(screen.queryByText('streams page')).not.toBeInTheDocument()
  })

  it('stays on the list when the chosen server does not answer', async () => {
    api.testConnection.mockResolvedValue({ success: false, error: 'dial tcp: refused', servers: [] } as unknown as connectionsApi.TestConnectionResponse)
    renderHome()
    fireEvent.click(await screen.findByRole('button', { name: /prod/ }))

    expect(await screen.findByText('dial tcp: refused')).toBeInTheDocument()
    expect(screen.queryByText('streams page')).not.toBeInTheDocument()
  })

  it('leads to the form of a new connection, which opens it once saved', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ConnectionSelector />} />
          <Route path="/settings/connections/new" element={<StateOfPage />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('link', { name: 'New Connection' }))
    expect(screen.getByText('{"opens":true}')).toBeInTheDocument()
  })
})
