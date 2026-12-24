import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ConnectError, Code } from '@connectrpc/connect'
import { render, screen, fireEvent, waitFor } from '@/test/utils'
import { toast } from '@/utils/toast'
import * as connectionsApi from '@/api/connections'
import ConnectionSelector from './ConnectionSelector'

vi.mock('@/utils/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}))

vi.mock('@/api/connections', async (importOriginal) => ({
  ...(await importOriginal<typeof connectionsApi>()),
  getConnections: vi.fn(),
  createConnection: vi.fn(),
  testConnection: vi.fn(),
}))

const last = vi.hoisted(() => ({ id: null as string | null, forget: vi.fn() }))

vi.mock('@/contexts/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/contexts/connection')>()),
  lastConnectionId: () => last.id,
  forgetLastConnection: last.forget,
}))

const api = vi.mocked(connectionsApi)

function openNewForm() {
  render(
    <MemoryRouter>
      <ConnectionSelector />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: /New Connection/i }))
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
    expect(last.forget).toHaveBeenCalledTimes(state ? 1 : 0)
  })

  it('stays on the list when the chosen server does not answer', async () => {
    api.testConnection.mockResolvedValue({ success: false, error: 'dial tcp: refused', servers: [] } as unknown as connectionsApi.TestConnectionResponse)
    renderHome()
    fireEvent.click(await screen.findByRole('button', { name: /prod/ }))

    expect(await screen.findByText('dial tcp: refused')).toBeInTheDocument()
    expect(screen.queryByText('streams page')).not.toBeInTheDocument()
  })

  it('reports a failed create inline only', async () => {
    api.createConnection.mockRejectedValue(
      new ConnectError('connection name is required', Code.InvalidArgument),
    )
    openNewForm()

    fireEvent.change(screen.getByLabelText('Server URL 1'), {
      target: { value: 'nats://localhost:4222' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))

    expect(await screen.findByText('Connection name is required')).toBeInTheDocument()
    await waitFor(() => expect(api.createConnection).toHaveBeenCalledTimes(1))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('checks a new connection before it opens, and saves one that does not answer only when asked to', async () => {
    api.testConnection.mockResolvedValue({ success: false, error: 'Cannot connect to 127.0.0.1:4: connection refused', servers: [] } as unknown as connectionsApi.TestConnectionResponse)
    api.createConnection.mockResolvedValue(prod)
    openNewForm()
    fireEvent.change(screen.getByLabelText('Server URL 1'), { target: { value: '127.0.0.1:4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))

    expect(await screen.findByText(/connection refused/)).toBeInTheDocument()
    expect(api.createConnection).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Save and open it anyway' }))
    await waitFor(() => expect(api.createConnection).toHaveBeenCalledTimes(1))
  })

  it('clears the error of the server once the form is sent again', async () => {
    api.createConnection.mockRejectedValue(new ConnectError('connection name already in use', Code.AlreadyExists))
    openNewForm()
    const url = screen.getByLabelText('Server URL 1')
    fireEvent.change(url, { target: { value: 'localhost' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByText('Connection name already in use')).toBeInTheDocument()

    fireEvent.change(url, { target: { value: 'http://bad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))

    expect(screen.queryByText('Connection name already in use')).not.toBeInTheDocument()
    expect(url).toBeInvalid()
  })

  it('reports a failed test inline only', async () => {
    api.testConnection.mockRejectedValue(new ConnectError('boom', Code.Unavailable))
    openNewForm()

    fireEvent.change(screen.getByLabelText('Server URL 1'), {
      target: { value: 'nats://localhost:4222' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText('Boom')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('blocks Test on a malformed server URL instead of dialing it', async () => {
    openNewForm()

    fireEvent.change(screen.getByLabelText('Server URL 1'), { target: { value: 'http://localhost' } })
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText(/nats:\/\//)).toBeInTheDocument()
    expect(api.testConnection).not.toHaveBeenCalled()
  })

  it('flags a whitespace-only name inline instead of letting the server reject it', async () => {
    openNewForm()

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '   ' } })
    fireEvent.change(screen.getByLabelText('Server URL 1'), {
      target: { value: 'nats://localhost:4222' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))

    expect(await screen.findByText('Name is required')).toBeInTheDocument()
    expect(api.createConnection).not.toHaveBeenCalled()
  })

  it('strips the [code] prefix from a rejected probe result', async () => {
    api.testConnection.mockResolvedValue({
      success: false,
      error: '[unavailable] nats: no servers available for connection',
      servers: [],
    } as unknown as connectionsApi.TestConnectionResponse)
    openNewForm()

    fireEvent.change(screen.getByLabelText('Server URL 1'), {
      target: { value: 'nats://localhost:4222' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText('nats: no servers available for connection')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })
})
